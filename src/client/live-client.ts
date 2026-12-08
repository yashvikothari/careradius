/**
 * Live client (Requirements 4.1, 4.2, 4.7, 4.9, 12.4, 12.7, 13.2, 14.3, 14.4, 14.6).
 * Loaded only through dynamic import() when the user clicks "Run Live Route Check".
 * No server-only or AWS imports. Provider data is returned to the caller and kept in memory only.
 */
import type { Board } from "../engine/types";
import { ruleMessage, validateBoardRequest } from "../validation/board-schema";
import type { LiveResponse, WireBoard } from "../validation/board-schema";
import { retryingFetch } from "./retry";

export const LIVE_CHECK_PATH = "/api/live-check";

export type LiveOutcome =
  | { kind: "success"; data: LiveResponse }
  | { kind: "rate-limited"; limit: "client" | "global" | null; resetsAt: number | null }
  | { kind: "paused" }
  | { kind: "rate-limit-unavailable" }
  | { kind: "invalid"; message: string }
  | { kind: "error"; message: string; retryable: boolean };

export interface RunOptions {
  onRetry?: (retryNumber: number) => void;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Overrides the generated key (tests). Production uses one randomUUID per click. */
  idempotencyKey?: string;
}

/** Converts the in-app Board to the wire shape (user-entered fields only). */
export function toWireBoard(board: Board): WireBoard {
  return {
    anchors: board.anchors.map((a) => ({
      type: a.type,
      ...(a.label !== undefined ? { label: a.label } : {}),
      lon: a.lon,
      lat: a.lat,
      allowedMinutes: a.allowedMinutes,
    })),
    homes: board.homes.map((h) => ({
      ...(h.label !== undefined ? { label: h.label } : {}),
      lon: h.lon,
      lat: h.lat,
    })),
  };
}

interface ErrorBody {
  code?: string;
  message?: string;
  limit?: string;
  resetsAt?: number;
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function isLiveResponse(v: unknown): v is LiveResponse {
  if (typeof v !== "object" || v === null) return false;
  const o = v as { isolines?: unknown; minutes?: unknown };
  return Array.isArray(o.isolines) && Array.isArray(o.minutes);
}

const GENERIC_ERROR = "The live check could not be completed.";

/** One click = one idempotency key, reused on every retry of this call. */
export async function runLiveCheck(board: Board, options: RunOptions = {}): Promise<LiveOutcome> {
  const checked = validateBoardRequest(toWireBoard(board));
  if (!checked.ok) return { kind: "invalid", message: ruleMessage(checked.rule) };

  const idempotencyKey = options.idempotencyKey ?? crypto.randomUUID();
  let res: Response;
  try {
    res = await retryingFetch(
      LIVE_CHECK_PATH,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(checked.value),
        cache: "no-store",
      },
      {
        idempotencyKey,
        onRetry: options.onRetry,
        sleep: options.sleep,
        fetchImpl: options.fetchImpl,
      },
    );
  } catch {
    return { kind: "error", message: "Could not reach the backend.", retryable: true };
  }

  const body = await readJson(res);
  const err: ErrorBody = typeof body === "object" && body !== null ? (body as ErrorBody) : {};

  if (res.status === 200) {
    return isLiveResponse(body)
      ? { kind: "success", data: { isolines: body.isolines, minutes: body.minutes } }
      : { kind: "error", message: GENERIC_ERROR, retryable: false };
  }
  if (res.status === 429) {
    return {
      kind: "rate-limited",
      limit: err.limit === "client" || err.limit === "global" ? err.limit : null,
      resetsAt: typeof err.resetsAt === "number" ? err.resetsAt : null,
    };
  }
  if (res.status === 503 && err.code === "LIVE_ROUTING_DISABLED") return { kind: "paused" };
  if (res.status === 503 && err.code === "RATE_LIMIT_UNAVAILABLE") return { kind: "rate-limit-unavailable" };

  const message = typeof err.message === "string" && err.message ? err.message : GENERIC_ERROR;
  return { kind: "error", message, retryable: res.status === 502 || res.status === 503 || res.status === 504 };
}
