// Lazy-only module: must not be imported from the guest path.
import { createClient, type BackendClient } from "@aws-amplifygen3/backend-client-js";
import { retryingFetch } from "../client/retry";

/** Sanitized failure shared by Auth and BoardStore. Never carries provider text. */
export type PersistenceCode =
  | "UNAVAILABLE"
  | "NOT_SIGNED_IN"
  | "AUTH_FAILED"
  | "INVALID_BOARD"
  | "NOT_FOUND";

export const PERSISTENCE_MESSAGES: Record<PersistenceCode, string> = {
  UNAVAILABLE: "Saving is unavailable",
  NOT_SIGNED_IN: "Sign in to save boards",
  AUTH_FAILED: "Could not sign in",
  INVALID_BOARD: "Could not load board",
  NOT_FOUND: "Board not found",
};

export type PersistenceResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: PersistenceCode; message: string };

export function fail<T = never>(code: PersistenceCode): PersistenceResult<T> {
  return { ok: false, code, message: PERSISTENCE_MESSAGES[code] };
}

export function succeed<T>(value: T): PersistenceResult<T> {
  return { ok: true, value };
}

let client: BackendClient | null = null;

/**
 * Lazily creates the single browser client from the publishable key only.
 * Returns null when the backend is not configured. Constructing the client
 * is what may start auth traffic, so nothing here runs at page load.
 */
export function getBackend(): BackendClient | null {
  if (client) return client;
  const url = process.env.AMPLIFY_BACKEND_URL;
  const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  try {
    client = createClient(url, key, {
      global: {
        // Retry reads only: a write may already have been applied.
        fetch: (input, init) => {
          const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
          return method === "GET" || method === "HEAD"
            ? retryingFetch(input, init)
            : globalThis.fetch(input, init);
        },
      },
    });
  } catch {
    return null;
  }
  return client;
}

/** Test hook: drop the cached client. */
export function resetBackendForTests(): void {
  client = null;
}
