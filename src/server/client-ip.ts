import "server-only";

import { createHmac } from "node:crypto";

/** Shared bucket for requests whose client IP cannot be determined. */
export const UNKNOWN_IP = "unknown";

/** Thrown by clientHash when IP_HASH_SALT is missing. The handler maps it to 503 (fail closed). */
export class MissingSaltError extends Error {
  readonly code = "MISSING_SALT";
  constructor() {
    super("client hash salt is not configured");
    this.name = "MissingSaltError";
  }
}

function resolveHops(hops?: number): number {
  if (hops !== undefined) return Number.isInteger(hops) && hops >= 1 ? hops : 1;
  const raw = process.env.TRUSTED_PROXY_HOPS;
  const n = raw !== undefined && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : 1;
  return n >= 1 ? n : 1;
}

/**
 * Returns the x-forwarded-for entry `hops` from the right (1 = last entry).
 * A missing header, empty entry, or too few entries maps to the shared "unknown" bucket.
 */
export function extractClientIp(
  xForwardedFor: string | null | undefined,
  hops?: number,
): string {
  if (!xForwardedFor) return UNKNOWN_IP;
  const entries = xForwardedFor.split(",").map((e) => e.trim());
  const entry = entries[entries.length - resolveHops(hops)];
  return entry ? entry : UNKNOWN_IP;
}

/** True when a non-empty IP_HASH_SALT is configured. Read at call time. */
export function isSaltConfigured(salt: string | undefined = process.env.IP_HASH_SALT): boolean {
  return typeof salt === "string" && salt.length > 0;
}

/** HMAC-SHA-256(salt, ip) as 64-char lowercase hex. Throws MissingSaltError without a salt. */
export function clientHash(
  ip: string,
  salt: string | undefined = process.env.IP_HASH_SALT,
): string {
  if (!isSaltConfigured(salt)) throw new MissingSaltError();
  return createHmac("sha256", salt as string).update(ip).digest("hex");
}
