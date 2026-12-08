/**
 * Server configuration. Values are parsed from process.env on every call
 * (never cached at module load) and never come from request input.
 */

export const DEFAULT_RATE_LIMIT_PER_IP_HOUR = 5;
export const DEFAULT_RATE_LIMIT_GLOBAL_DAY = 100;
export const DEFAULT_RATE_LIMIT_TABLE = "careradius-rate-limit";
export const DEFAULT_TRUSTED_PROXY_HOPS = 1;

/** Parses a strict base-10 integer >= min; anything else yields the fallback. */
function parseInt10(raw: string | undefined, fallback: number, min: number): number {
  if (raw === undefined) return fallback;
  const text = raw.trim();
  if (!/^\d+$/.test(text)) return fallback;
  const n = Number(text);
  return Number.isSafeInteger(n) && n >= min ? n : fallback;
}

export interface ServerConfig {
  readonly rateLimitPerIpHour: number;
  readonly rateLimitGlobalDay: number;
  readonly rateLimitTable: string;
  readonly trustedProxyHops: number;
}

export function getConfig(): ServerConfig {
  const table = process.env.RATE_LIMIT_TABLE?.trim();
  return {
    rateLimitPerIpHour: parseInt10(
      process.env.RATE_LIMIT_PER_IP_HOUR,
      DEFAULT_RATE_LIMIT_PER_IP_HOUR,
      1,
    ),
    rateLimitGlobalDay: parseInt10(
      process.env.RATE_LIMIT_GLOBAL_DAY,
      DEFAULT_RATE_LIMIT_GLOBAL_DAY,
      1,
    ),
    rateLimitTable: table ? table : DEFAULT_RATE_LIMIT_TABLE,
    trustedProxyHops: parseInt10(
      process.env.TRUSTED_PROXY_HOPS,
      DEFAULT_TRUSTED_PROXY_HOPS,
      0,
    ),
  };
}
