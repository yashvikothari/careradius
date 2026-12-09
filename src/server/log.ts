import "server-only";

export type RateLimitDecision = "admit" | "client" | "global" | "unavailable" | "n/a";

/** The only fields ever logged, one line per request. */
export interface LogEntry {
  ts: string;
  outcome: string;
  anchors: number;
  homes: number;
  rateLimit: RateLimitDecision;
  durationMs: number;
}

export interface RequestLogger {
  log(entry: LogEntry): void;
}

/** Matches coordinate-like numbers: any decimal number (e.g. 12.9716, -77.5946, 1e-5). */
const COORDINATE_RE = /[-+]?\d+\.\d+(?:[eE][-+]?\d+)?|[-+]?\d+[eE][-+]?\d+/g;

/** Removes coordinate-like numbers from a string. */
export function redact(value: string): string {
  return value.replace(COORDINATE_RE, "[redacted]");
}

/**
 * Summarises an error by `name` and AWS HTTP status only. The message and all other
 * properties are never read, so request coordinates they may contain cannot leak.
 */
export function errorSummary(err: unknown): { name: string; httpStatus?: number } {
  const name = err instanceof Error && typeof err.name === "string" ? err.name : "UnknownError";
  const meta = (err as { $metadata?: { httpStatusCode?: unknown } } | null)?.$metadata;
  const status = meta?.httpStatusCode;
  return typeof status === "number" && Number.isInteger(status)
    ? { name: redact(name), httpStatus: status }
    : { name: redact(name) };
}

function count(n: number): number {
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

/** Serialises an entry to a single JSON line with exactly the whitelisted keys. */
export function formatLogLine(entry: LogEntry): string {
  return JSON.stringify({
    // ISO timestamps contain a decimal fraction, so normalise instead of redacting.
    ts: Number.isNaN(Date.parse(entry.ts)) ? new Date(0).toISOString() : new Date(entry.ts).toISOString(),
    outcome: redact(String(entry.outcome)),
    anchors: count(entry.anchors),
    homes: count(entry.homes),
    rateLimit: entry.rateLimit,
    durationMs: count(Math.round(entry.durationMs)),
  });
}

/** Real logger: writes one JSON line to stdout. */
export const requestLogger: RequestLogger = {
  log(entry) {
    console.log(formatLogLine(entry));
  },
};

export const noopRequestLogger: RequestLogger = { log() {} };
