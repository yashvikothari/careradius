import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { decide, type RlConfig, type RlState } from "../../src/server/rate-limiter";

const total = (m: Map<string, number>): number => [...m.values()].reduce((a, b) => a + b, 0);
const emptyState = (): RlState => ({ clientHour: new Map(), globalDay: new Map(), idem: new Map() });

describe("Feature: care-radius-resilience-engine, Property 17: Idempotent replay does not consume counts", () => {
  /**
   * **Validates: Requirements 4.9, 14.6**
   */
  it("replays within 300 s are admitted without counting; after 300 s the key counts again", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5 }), // perClientPerHour (tight limits included)
        fc.integer({ min: 1, max: 5 }), // globalPerDay
        fc.integer({ min: 1_600_000_000_000, max: 1_900_000_000_000 }), // t0 ms
        fc.array(fc.integer({ min: 0, max: 300_000 }), { minLength: 1, maxLength: 10 }), // replay offsets
        fc.integer({ min: 301_000, max: 3_600_000 }), // post-expiry offset
        fc.string({ minLength: 1, maxLength: 12 }),
        fc.string({ minLength: 1, maxLength: 12 }),
        (perClientPerHour, globalPerDay, t0, offsets, afterOffset, clientHash, idemKey) => {
          const cfg: RlConfig = { perClientPerHour, globalPerDay, idempotencyTtlSec: 300 };
          const first = decide(emptyState(), { clientHash, idemKey, now: t0 }, cfg);
          expect(first.decision).toEqual({ admit: true, replay: false });
          expect(total(first.next.clientHour)).toBe(1);
          expect(total(first.next.globalDay)).toBe(1);

          let state = first.next;
          for (const off of [...offsets].sort((a, b) => a - b)) {
            const r = decide(state, { clientHash, idemKey, now: t0 + off }, cfg);
            expect(r.decision).toEqual({ admit: true, replay: true });
            expect(total(r.next.clientHour)).toBe(1);
            expect(total(r.next.globalDay)).toBe(1);
            state = r.next;
          }

          // After expiry the same key is a fresh request and counts again
          // (use roomy limits so window rollover or limits don't deny it).
          const roomy: RlConfig = { perClientPerHour: 100, globalPerDay: 100, idempotencyTtlSec: 300 };
          const later = decide(state, { clientHash, idemKey, now: t0 + afterOffset }, roomy);
          expect(later.decision).toEqual({ admit: true, replay: false });
          expect(total(later.next.clientHour)).toBe(2);
          expect(total(later.next.globalDay)).toBe(2);
        },
      ),
      { numRuns: 100 },
    );
  });
});
