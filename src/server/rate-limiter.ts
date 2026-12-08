/**
 * Pure admission model for the live-check rate limiter. No I/O.
 * Times: `now` and window bounds are epoch milliseconds; `expiresAt` values
 * are epoch seconds (DynamoDB TTL). `resetsAt` is epoch milliseconds.
 */

export interface RlConfig {
  perClientPerHour: number;
  globalPerDay: number;
  idempotencyTtlSec: 300;
}

export interface RlState {
  /** key `<clientHash>#<yyyymmddhh>` to count */
  clientHour: Map<string, number>;
  /** key `<yyyymmdd>` to count */
  globalDay: Map<string, number>;
  /** key `<clientHash>#<idemKey>` to expiresAt (epoch seconds) */
  idem: Map<string, number>;
}

export type Decision =
  | { admit: true; replay: boolean }
  | { admit: false; limit: "client" | "global"; resetsAt: number };

export interface Window {
  startMs: number;
  endMs: number;
  /** yyyymmddhh for hours, yyyymmdd for days (UTC) */
  key: string;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** Counter items live for 24 h after their window ends (within the 48 h bound). */
export const COUNTER_TTL_AFTER_WINDOW_SEC = 86_400;

const p2 = (n: number): string => String(n).padStart(2, "0");

export function hourWindow(nowMs: number): Window {
  const startMs = Math.floor(nowMs / HOUR_MS) * HOUR_MS;
  const d = new Date(startMs);
  const key = `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}${p2(d.getUTCHours())}`;
  return { startMs, endMs: startMs + HOUR_MS, key };
}

export function dayWindow(nowMs: number): Window {
  const startMs = Math.floor(nowMs / DAY_MS) * DAY_MS;
  const d = new Date(startMs);
  const key = `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}`;
  return { startMs, endMs: startMs + DAY_MS, key };
}

/** Counter `expiresAt` (epoch seconds): window end + 24 h. */
export function counterExpiresAt(w: Window): number {
  return Math.floor(w.endMs / 1000) + COUNTER_TTL_AFTER_WINDOW_SEC;
}

/** Idempotency `expiresAt` (epoch seconds): creation time + ttl. */
export function idemExpiresAt(nowMs: number, cfg: RlConfig): number {
  return Math.floor(nowMs / 1000) + cfg.idempotencyTtlSec;
}

/** End of the window that applies to the given limit, epoch milliseconds. */
export function resetsAt(limit: "client" | "global", nowMs: number): number {
  return limit === "client" ? hourWindow(nowMs).endMs : dayWindow(nowMs).endMs;
}

export function decide(
  state: RlState,
  req: { clientHash: string; idemKey: string; now: number },
  cfg: RlConfig,
): { decision: Decision; next: RlState } {
  const nowSec = Math.floor(req.now / 1000);
  const idemId = `${req.clientHash}#${req.idemKey}`;

  // Replay: a live idempotency record (expiresAt >= now) is admitted with no new count.
  const existing = state.idem.get(idemId);
  if (existing !== undefined && existing >= nowSec) {
    return { decision: { admit: true, replay: true }, next: state };
  }

  const clientKey = `${req.clientHash}#${hourWindow(req.now).key}`;
  const globalKey = dayWindow(req.now).key;
  const clientCount = state.clientHour.get(clientKey) ?? 0;
  const globalCount = state.globalDay.get(globalKey) ?? 0;

  // Denials return the original state untouched.
  if (clientCount >= cfg.perClientPerHour) {
    return {
      decision: { admit: false, limit: "client", resetsAt: resetsAt("client", req.now) },
      next: state,
    };
  }
  if (globalCount >= cfg.globalPerDay) {
    return {
      decision: { admit: false, limit: "global", resetsAt: resetsAt("global", req.now) },
      next: state,
    };
  }

  const next: RlState = {
    clientHour: new Map(state.clientHour).set(clientKey, clientCount + 1),
    globalDay: new Map(state.globalDay).set(globalKey, globalCount + 1),
    idem: new Map(state.idem).set(idemId, idemExpiresAt(req.now, cfg)),
  };
  return { decision: { admit: true, replay: false }, next };
}
