import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../../next.config";
import { buildSecurityHeaders, OPENFREEMAP_HOST } from "./security-headers";

const REQUIRED: Record<string, string> = {
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

function toMap(rules: { headers: { key: string; value: string }[] }[]): Record<string, string> {
  return Object.fromEntries(rules.flatMap((r) => r.headers.map((h) => [h.key, h.value])));
}

function connectSrc(csp: string): string[] {
  const d = csp.split(";").map((s) => s.trim()).find((s) => s.startsWith("connect-src "));
  return d ? d.split(/\s+/).slice(1) : [];
}

function expectRequired(map: Record<string, string>) {
  for (const [k, v] of Object.entries(REQUIRED)) expect(map[k]).toBe(v);
  expect(map["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
}

describe("security headers (Requirements 17.8, 17.9)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("builder emits every required header", () => {
    expectRequired(toMap(buildSecurityHeaders()));
  });

  it("connect-src is self + OpenFreeMap without a backend", () => {
    const csp = toMap(buildSecurityHeaders())["Content-Security-Policy"];
    expect(connectSrc(csp)).toEqual(["'self'", OPENFREEMAP_HOST]);
  });

  it("connect-src is self + backend origin + OpenFreeMap with a backend", () => {
    const csp = toMap(buildSecurityHeaders({ backendUrl: "https://api.example.com/v1/x" }))[
      "Content-Security-Policy"
    ];
    expect(connectSrc(csp)).toEqual(["'self'", "https://api.example.com", OPENFREEMAP_HOST]);
  });

  it("ignores an invalid backend URL", () => {
    const csp = toMap(buildSecurityHeaders({ backendUrl: "javascript:alert(1)" }))[
      "Content-Security-Policy"
    ];
    expect(connectSrc(csp)).toEqual(["'self'", OPENFREEMAP_HOST]);
  });

  it("next.config headers() without NEXT_PUBLIC_BACKEND_URL", async () => {
    vi.stubEnv("NEXT_PUBLIC_BACKEND_URL", "");
    const map = toMap(await nextConfig.headers!());
    expectRequired(map);
    expect(connectSrc(map["Content-Security-Policy"])).toEqual(["'self'", OPENFREEMAP_HOST]);
  });

  it("next.config headers() with NEXT_PUBLIC_BACKEND_URL", async () => {
    vi.stubEnv("NEXT_PUBLIC_BACKEND_URL", "https://backend.example.org");
    const map = toMap(await nextConfig.headers!());
    expectRequired(map);
    expect(connectSrc(map["Content-Security-Policy"])).toEqual([
      "'self'",
      "https://backend.example.org",
      OPENFREEMAP_HOST,
    ]);
  });
});
