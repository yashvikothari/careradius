/**
 * Security header construction for next.config.ts `headers()`.
 * Pure and importable so tests can call it directly. Requirements 17.7, 17.8, 17.9.
 */

export const OPENFREEMAP_HOST = "https://tiles.openfreemap.org";

export interface HeaderKV {
  key: string;
  value: string;
}

export interface HeaderRule {
  source: string;
  headers: HeaderKV[];
}

export interface SecurityHeaderOptions {
  /** Backend URL (NEXT_PUBLIC_BACKEND_URL). Omitted/blank means the backend is not enabled. */
  backendUrl?: string;
  /** Allows 'unsafe-eval' for the React dev runtime only. */
  isDev?: boolean;
}

/** Reduces a URL to its http(s) origin, or undefined when blank or invalid. */
export function backendOrigin(raw: string | undefined): string | undefined {
  const v = raw?.trim();
  if (!v) return undefined;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" && u.protocol !== "http:") return undefined;
    return u.origin;
  } catch {
    return undefined;
  }
}

export function buildCsp(options: SecurityHeaderOptions = {}): string {
  const backend = backendOrigin(options.backendUrl);
  const connect = ["'self'", ...(backend ? [backend] : []), OPENFREEMAP_HOST];
  const script = ["'self'", "'unsafe-inline'", ...(options.isDev ? ["'unsafe-eval'"] : [])];
  return [
    "default-src 'self'",
    `script-src ${script.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "worker-src 'self' blob:",
    "child-src blob:",
    `connect-src ${connect.join(" ")}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

export function buildSecurityHeaders(options: SecurityHeaderOptions = {}): HeaderRule[] {
  return [
    {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: buildCsp(options) },
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      ],
    },
  ];
}
