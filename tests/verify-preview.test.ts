// @ts-expect-error plain .mjs script without types
import { run, validatePreviewUrl, parseArgs } from "../scripts/verify-preview.mjs";
import { describe, expect, it } from "vitest";

const SEC = {
  "content-security-policy": "x",
  "strict-transport-security": "x",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "x",
};

function makeFetch(live: boolean, limit = 2) {
  let n = 0;
  return async (url: string, init: { method: string; body?: string }) => {
    if (init.method === "GET" && url.endsWith("/")) return new Response("<html>", { headers: SEC });
    if (init.method === "GET") return new Response("{}", { status: 405 });
    if (!live) return Response.json({ code: "LIVE_ROUTING_DISABLED" }, { status: 503 });
    if (init.body === "{}") return Response.json({ code: "MALFORMED" }, { status: 400 });
    n++;
    if (n > limit) return Response.json({ code: "RATE_LIMITED" }, { status: 429 });
    return Response.json({ isolines: [], minutes: [] }, { headers: { "Cache-Control": "no-store" } });
  };
}

describe("verify-preview", () => {
  it("validates URLs", () => {
    expect(validatePreviewUrl("https://a.example")).toBe("https://a.example");
    expect(validatePreviewUrl("http://localhost:3000")).toBe("http://localhost:3000");
    expect(() => validatePreviewUrl("http://a.example")).toThrow();
    expect(() => validatePreviewUrl("ftp://a.example")).toThrow();
    expect(() => parseArgs(["https://a.example", "--limit", "0"])).toThrow();
  });

  it("passes in live mode including the rate limit", async () => {
    const out: string[] = [];
    const code = await run(["https://a.example", "--expect-live", "--check-rate-limit", "--limit", "2"], makeFetch(true), (s: string) => out.push(s));
    expect(code).toBe(0);
    expect(out.join("\n")).not.toMatch(/72\.|23\./);
  });

  it("passes in disabled mode and fails when live was expected", async () => {
    const log = () => {};
    expect(await run(["https://a.example", "--expect-disabled"], makeFetch(false), log)).toBe(0);
    expect(await run(["https://a.example", "--expect-live"], makeFetch(false), log)).toBe(1);
  });

  it("fails when headers are missing", async () => {
    const f = async (url: string, init: { method: string }) =>
      init.method === "GET" && url.endsWith("/") ? new Response("") : makeFetch(true)(url, init);
    expect(await run(["https://a.example", "--expect-live"], f, () => {})).toBe(1);
  });
});
