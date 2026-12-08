import "server-only";

import { validateBoardRequest, ruleMessage, type LiveResponse, type WireBoard } from "../validation/board-schema";
import { LIMITS } from "../validation/limits";
import { admit, type AdmissionResult } from "./admission";
import { clientHash, extractClientIp } from "./client-ip";
import { getConfig } from "./config";
import { isLiveRoutingEnabled } from "./kill-switch";
import { runRouting } from "./routing-service";

/** Logger dependency. Defaults to a no-op until task 14.1. Never receives provider data. */
export interface HandlerLogger {
  log(event: string, fields?: Record<string, string | number | boolean>): void;
}

export interface HandlerDeps {
  isEnabled: () => boolean;
  admit: (req: { clientHash: string; idemKey: string }) => Promise<AdmissionResult>;
  run: (board: WireBoard) => Promise<LiveResponse>;
  clientHash: (ip: string) => string;
  trustedProxyHops: () => number;
  logger: HandlerLogger;
}

const noopLogger: HandlerLogger = { log() {} };

export const defaultDeps: HandlerDeps = {
  isEnabled: isLiveRoutingEnabled,
  admit: (req) => admit(req),
  run: (board) => runRouting(board),
  clientHash: (ip) => clientHash(ip),
  trustedProxyHops: () => getConfig().trustedProxyHops,
  logger: noopLogger,
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra },
  });
}

function error(status: number, code: string, message: string, extra?: Record<string, unknown>): Response {
  return json(status, { code, message, ...extra });
}

export function methodNotAllowed(): Response {
  return new Response(JSON.stringify({ code: "METHOD_NOT_ALLOWED", message: "Method not allowed." }), {
      status: 405,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store", Allow: "POST" },
    });
}

export async function handleLiveCheck(
  request: Request,
  overrides: Partial<HandlerDeps> = {},
): Promise<Response> {
  const deps: HandlerDeps = { ...defaultDeps, ...overrides };

  // 1. Kill switch (no AWS call).
  if (!deps.isEnabled()) {
    return error(503, "LIVE_ROUTING_DISABLED", "Live routing is currently disabled.");
  }

  // 2. Body size, measured in bytes before parsing.
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > LIMITS.maxBodyBytes) {
    return error(413, "PAYLOAD_TOO_LARGE", "Request body is too large.");
  }
  let text: string;
  try {
    text = await request.text();
  } catch {
    return error(400, "MALFORMED", ruleMessage("MALFORMED"));
  }
  if (Buffer.byteLength(text, "utf8") > LIMITS.maxBodyBytes) {
    return error(413, "PAYLOAD_TOO_LARGE", "Request body is too large.");
  }

  // 3. JSON parse and validation.
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return error(400, "MALFORMED", ruleMessage("MALFORMED"));
  }
  const validation = validateBoardRequest(parsed);
  if (!validation.ok) {
    return error(400, validation.rule, ruleMessage(validation.rule));
  }

  // 4. Idempotency key.
  const idemKey = request.headers.get("idempotency-key");
  if (!idemKey || !UUID_RE.test(idemKey)) {
    return error(400, "INVALID_IDEMPOTENCY_KEY", "Idempotency-Key must be a UUID.");
  }

  // 5. Rate limit (fails closed on missing salt or any admission failure).
  let admission: AdmissionResult;
  try {
    const ip = extractClientIp(request.headers.get("x-forwarded-for"), deps.trustedProxyHops());
    admission = await deps.admit({ clientHash: deps.clientHash(ip), idemKey: idemKey.toLowerCase() });
  } catch {
    return error(503, "RATE_LIMIT_UNAVAILABLE", "Rate limiting is unavailable.");
  }
  if (!admission.admit) {
    if (admission.limit === "unavailable") {
      return error(503, "RATE_LIMIT_UNAVAILABLE", "Rate limiting is unavailable.");
    }
    return error(429, "RATE_LIMITED", "Rate limit reached.", {
      limit: admission.limit,
      resetsAt: admission.resetsAt,
    });
  }

  // 6. Routing.
  try {
    const result = await deps.run(validation.value);
    deps.logger.log("live-check.ok");
    return json(200, result);
  } catch {
    deps.logger.log("live-check.upstream-error");
    return error(502, "UPSTREAM_ERROR", "The routing provider failed.");
  }
}
