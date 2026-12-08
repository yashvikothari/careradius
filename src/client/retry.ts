/**
 * Retry_Handler (Requirements 13.5, 14.1, 14.2, 14.5, 14.6).
 * Pure client code: no server-only or AWS imports (guest bundle).
 */

export const MAX_RETRIES = 5;

/** Wait before retry number n (1-based): 1, 2, 4, 8, 8 seconds. */
export const backoffSeconds = (retryNumber: number): number =>
  Math.min(8, 2 ** (retryNumber - 1));

/** Retry only 502, 504, and 503 unless the body code is LIVE_ROUTING_DISABLED. */
export function shouldRetry(status: number, body: { code?: string } | null): boolean {
  if (status === 503 && body?.code === "LIVE_ROUTING_DISABLED") return false;
  return status === 502 || status === 503 || status === 504;
}

export interface RetryOptions {
  /** Sent as the `Idempotency-Key` header on every attempt. */
  idempotencyKey?: string;
  /** Called with the retry number (1..5) before waiting for that retry. */
  onRetry?: (retryNumber: number) => void;
  /** Injectable sleep for tests. Receives milliseconds. */
  sleep?: (ms: number) => Promise<void>;
  /** Injectable fetch for tests. Defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

async function readBody(res: Response): Promise<{ code?: string } | null> {
  try {
    const parsed: unknown = await res.clone().json();
    return parsed !== null && typeof parsed === "object" ? (parsed as { code?: string }) : null;
  } catch {
    return null;
  }
}

/**
 * Fetch with up to MAX_RETRIES retries on retryable statuses. The same
 * Idempotency-Key is sent on every attempt. Returns the final response.
 */
export async function retryingFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
  options: RetryOptions = {},
): Promise<Response> {
  const { idempotencyKey, onRetry, sleep = defaultSleep, fetchImpl } = options;
  const doFetch = fetchImpl ?? ((i, n) => fetch(i, n));

  const headers = new Headers(init.headers);
  if (idempotencyKey !== undefined) headers.set("Idempotency-Key", idempotencyKey);
  const attemptInit: RequestInit = { ...init, headers };

  let retries = 0;
  for (;;) {
    const res = await doFetch(input, attemptInit);
    if (retries >= MAX_RETRIES) return res;
    if (!shouldRetry(res.status, await readBody(res))) return res;
    retries += 1;
    onRetry?.(retries);
    await sleep(backoffSeconds(retries) * 1000);
  }
}
