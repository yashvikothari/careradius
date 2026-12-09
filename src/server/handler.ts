import "server-only";

import { validateBoardRequest, ruleMessage, type LiveResponse, type WireBoard } from "../validation/board-schema";
import { LIMITS } from "../validation/limits";
import { admit, type AdmissionResult } from "./admission";
import { clientHash, extractClientIp } from "./client-ip";
import { getConfig } from "./config";
import { isLiveRoutingEnabled } from "./kill-switch";
import { requestLogger, type RateLimitDecision, type RequestLogger } from "./log";
import { runRouting } from "./routing-service";

export interface HandlerDeps {
  isEnabled: () => boolean;
  admit: (req: { clientHash: string; idemKey: string }) => Promise<AdmissionResult>;
  run: (board: WireBoard) => Promise<LiveResponse>;
  clientHash: (ip: string) => string;
  trustedProxyHops: () => number;
  /** Receives one whitelisted entry per request. Defaults to the real stdout JSON logger. */
  logger: RequestLogger;
}

export const defaultDeps: HandlerDeps = {
  isEnabled: isLiveRoutingEnabled,
  admit: (req) => admit(req),
  run: (board) => runRouting(board),
  clientHash: (ip) => clientHash(ip),
  trustedProxyHops: () => getConfig().trustedProxyHops,
  logger: requestLogger,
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

interface RequestTrace {
  outcome: string;
  anchors: number;
  homes: number;
  rateLimit: RateLimitDecision;
}

export async function handleLiveCheck(
  request: Request,
  overrides: Partial<HandlerDeps> = {},
): Promise<Response> {
  const deps: HandlerDeps = { ...defaultDeps, ...overrides };
  const start = Date.now();
  const trace: RequestTrace = { outcome: "INTERNAL_ERROR", anchors: 0, homes: 0, rateLimit: "n/a" };

  try {
    return await process(request, deps, trace);
  } finally {
    // Exactly one log line per request, whitelisted fields only. Never affects the response.
    try {
      deps.logger.log({
        ts: new Date(start).toISOString(),
        outcome: trace.outcome,
        anchors: trace.anchors,
        homes: trace.homes,
        rateLimit: trace.rateLimit,
        durationMs: Date.now() - start,
      });
    } catch {
      // ignore logger failures
    }
  }
}

async function process(request: Request, deps: HandlerDeps, trace: RequestTrace): Promise<Response> {
  const fail = (status: number, code: string, message: string, extra?: Record<string, unknown>): Response => {
    trace.outcome = code;
    return error(status, code, message, extra);
  };

  // 1. Kill switch (no AWS call).
  if (!deps.isEnabled()) {
    return fail(503, "LIVE_ROUTING_DISABLED", "Live routing is currently disabled.");
  }

  // 2. Body size, measured in bytes before parsing.
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > LIMITS.maxBodyBytes) {
    return fail(413, "PAYLOAD_TOO_LARGE", "Request body is too large.");
  }
  let text: string;
  try {
    text = await request.text();
  } catch {
    return fail(400, "MALFORMED", ruleMessage("MALFORMED"));
  }
  if (Buffer.byteLength(text, "utf8") > LIMITS.maxBodyBytes) {
    return fail(413, "PAYLOAD_TOO_LARGE", "Request body is too large.");
  }

  // 3. JSON parse and validation.
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail(400, "MALFORMED", ruleMessage("MALFORMED"));
  }
  const validation = validateBoardRequest(parsed);
  if (!validation.ok) {
    return fail(400, validation.rule, ruleMessage(validation.rule));
  }
  trace.anchors = validation.value.anchors.length;
  trace.homes = validation.value.homes.length;

  // 4. Idempotency key.
  const idemKey = request.headers.get("idempotency-key");
  if (!idemKey || !UUID_RE.test(idemKey)) {
    return fail(400, "INVALID_IDEMPOTENCY_KEY", "Idempotency-Key must be a UUID.");
  }

  // 5. Rate limit (fails closed on missing salt or any admission failure).
  let admission: AdmissionResult;
  try {
    const ip = extractClientIp(request.headers.get("x-forwarded-for"), deps.trustedProxyHops());
    admission = await deps.admit({ clientHash: deps.clientHash(ip), idemKey: idemKey.toLowerCase() });
  } catch {
    trace.rateLimit = "unavailable";
    return fail(503, "RATE_LIMIT_UNAVAILABLE", "Rate limiting is unavailable.");
  }
  if (!admission.admit) {
    trace.rateLimit = admission.limit;
    if (admission.limit === "unavailable") {
      return fail(503, "RATE_LIMIT_UNAVAILABLE", "Rate limiting is unavailable.");
    }
    return fail(429, "RATE_LIMITED", "Rate limit reached.", {
      limit: admission.limit,
      resetsAt: admission.resetsAt,
    });
  }
  trace.rateLimit = "admit";

  // 6. Routing.
  try {
    const result = await deps.run(validation.value);
    trace.outcome = "OK";
    return json(200, result);
  } catch {
    return fail(502, "UPSTREAM_ERROR", "The routing provider failed.");
  }
}
