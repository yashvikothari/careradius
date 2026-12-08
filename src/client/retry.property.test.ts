import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { MAX_RETRIES, backoffSeconds, retryingFetch, shouldRetry } from "./retry";

// Feature: care-radius-resilience-engine, Property 21: Retry policy
// **Validates: Requirements 13.5, 14.1, 14.2, 14.5**

const NUM_RUNS = 100;
const RETRYABLE = [502, 504];

const arbStatus = fc.integer({ min: 100, max: 599 });
const arbCode = fc.option(fc.constantFrom("LIVE_ROUTING_DISABLED", "OTHER", "X"), { nil: undefined });

const makeRes = (status: number, code?: string): Response =>
  new Response(JSON.stringify(code ? { code } : {}), {
    status: status < 200 ? 200 : status,
    headers: { "content-type": "application/json" },
  });

// Response() rejects some statuses (e.g. 1xx), so build a minimal stand-in via a fake.
const fakeRes = (status: number, code?: string): Response =>
  ({
    status,
    clone() {
      return this;
    },
    json: async () => (code ? { code } : {}),
  }) as unknown as Response;

describe("Property 21: Retry policy", () => {
  it("shouldRetry is true only for 502, 504, and 503 without LIVE_ROUTING_DISABLED", () => {
    fc.assert(
      fc.property(arbStatus, arbCode, (status, code) => {
        const body = code === undefined ? null : { code };
        const expected =
          RETRYABLE.includes(status) || (status === 503 && code !== "LIVE_ROUTING_DISABLED");
        expect(shouldRetry(status, body)).toBe(expected);
      }),
      { numRuns: NUM_RUNS },
    );
    expect(shouldRetry(400, null)).toBe(false);
    expect(shouldRetry(429, null)).toBe(false);
  });

  it("backoffSeconds is 1,2,4,8,8 and doubles until the 8 second cap", () => {
    expect([1, 2, 3, 4, 5].map(backoffSeconds)).toEqual([1, 2, 4, 8, 8]);
    fc.assert(
      fc.property(fc.integer({ min: 1, max: MAX_RETRIES }), (n) => {
        expect(backoffSeconds(n)).toBeLessThanOrEqual(8);
        if (n > 1) expect(backoffSeconds(n)).toBe(Math.min(8, backoffSeconds(n - 1) * 2));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("retryingFetch retries at most 5 times, only on retryable statuses, with one idempotency key", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(arbStatus, arbCode), { minLength: 1, maxLength: 10 }),
        // Non-blank header-safe keys (Headers trims whitespace-only values).
        fc.stringMatching(/^[A-Za-z0-9-]{1,36}$/),
        async (script, key) => {
          const keys: (string | null)[] = [];
          const sleeps: number[] = [];
          const retryNums: number[] = [];
          let calls = 0;
          const fetchImpl = (async (_i: unknown, init?: RequestInit) => {
            keys.push(new Headers(init?.headers).get("Idempotency-Key"));
            const [status, code] = script[Math.min(calls, script.length - 1)];
            calls += 1;
            return fakeRes(status, code);
          }) as unknown as typeof fetch;

          const res = await retryingFetch("http://x.invalid/", { method: "POST" }, {
            idempotencyKey: key,
            fetchImpl,
            sleep: async (ms) => {
              sleeps.push(ms);
            },
            onRetry: (n) => retryNums.push(n),
          });

          // Expected number of attempts from the script.
          let expectedCalls = 1;
          for (let i = 0; i < MAX_RETRIES; i++) {
            const [status, code] = script[Math.min(i, script.length - 1)];
            const retry =
              RETRYABLE.includes(status) || (status === 503 && code !== "LIVE_ROUTING_DISABLED");
            if (!retry) break;
            expectedCalls += 1;
          }
          expect(calls).toBe(expectedCalls);
          expect(calls - 1).toBeLessThanOrEqual(MAX_RETRIES);
          expect(sleeps).toEqual(
            Array.from({ length: calls - 1 }, (_, i) => backoffSeconds(i + 1) * 1000),
          );
          expect(retryNums).toEqual(Array.from({ length: calls - 1 }, (_, i) => i + 1));
          expect(new Set(keys).size).toBe(1);
          expect(keys[0]).toBe(key);
          // Non-retryable first status is never retried.
          const [firstStatus, firstCode] = script[0];
          const firstRetry =
            RETRYABLE.includes(firstStatus) ||
            (firstStatus === 503 && firstCode !== "LIVE_ROUTING_DISABLED");
          if (!firstRetry) expect(calls).toBe(1);
          expect(res.status).toBe(script[Math.min(calls - 1, script.length - 1)][0]);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it("works with real Response objects (smoke)", async () => {
    let n = 0;
    const res = await retryingFetch("http://x.invalid/", {}, {
      idempotencyKey: "k",
      sleep: async () => {},
      fetchImpl: (async () => makeRes(n++ < 2 ? 502 : 200)) as unknown as typeof fetch,
    });
    expect(res.status).toBe(200);
    expect(n).toBe(3);
  });
});
