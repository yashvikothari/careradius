import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  counterExpiresAt,
  dayWindow,
  decide,
  hourWindow,
  idemExpiresAt,
  type RlConfig,
  type RlState,
} from "../../src/server/rate-limiter";

// Feature: care-radius-resilience-engine, Property 19: Counter expiry
// **Validates: Requirements 12.6**

const cfg: RlConfig = { perClientPerHour: 5, globalPerDay: 100, idempotencyTtlSec: 300 };
const nowArb = fc.integer({ min: 0, max: 4_102_444_800_000 }); // up to year 2100
const FORTY_EIGHT_H_SEC = 48 * 3600;

describe("Property 19: Counter expiry", () => {
  it("counter expiresAt is after window end and at most 48 h after it", () => {
    fc.assert(
      fc.property(nowArb, (now) => {
        for (const w of [hourWindow(now), dayWindow(now)]) {
          const exp = counterExpiresAt(w);
          const endSec = w.endMs / 1000;
          expect(exp).toBeGreaterThan(endSec);
          expect(exp - endSec).toBeLessThanOrEqual(FORTY_EIGHT_H_SEC);
        }
      }),
      { numRuns: 200 },
    );
  });

  it("idempotency expiresAt equals creation time plus 300 s, including via decide", () => {
    fc.assert(
      fc.property(nowArb, fc.string({ minLength: 1, maxLength: 8 }), (now, idemKey) => {
        const created = Math.floor(now / 1000);
        expect(idemExpiresAt(now, cfg)).toBe(created + 300);
        const empty: RlState = { clientHour: new Map(), globalDay: new Map(), idem: new Map() };
        const { next } = decide(empty, { clientHash: "c", idemKey, now }, cfg);
        expect(next.idem.get(`c#${idemKey}`)).toBe(created + 300);
      }),
      { numRuns: 200 },
    );
  });
});
