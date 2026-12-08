import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { estimatedMinutes } from "./minutes";

describe("estimatedMinutes", () => {
  // Feature: care-radius-resilience-engine, Property 3: Estimated minutes is the ceiling of seconds over 60
  // **Validates: Requirements 6.4, 20.7**
  it("is the ceiling of seconds over 60 for non-negative finite input", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          // Subnormal doubles (< ~1e-300) underflow when divided by 60; not realistic durations.
          fc.double({ min: 1e-6, max: 1e7, noNaN: true }),
          fc.integer({ min: 0, max: 1_000_000 }),
          fc.integer({ min: 0, max: 20_000 }).map((m) => m * 60),
        ),
        (seconds) => {
          const m = estimatedMinutes(seconds);
          expect(m).not.toBeNull();
          expect(m).toBe(Math.ceil(seconds / 60));
          expect(Number.isInteger(m)).toBe(true);
          expect((m as number) * 60).toBeGreaterThanOrEqual(seconds);
          expect(((m as number) - 1) * 60).toBeLessThan(seconds === 0 ? 1 : seconds + 1e-9);
        },
      ),
      { numRuns: 200 },
    );
  });

  // Feature: care-radius-resilience-engine, Property 3: Estimated minutes is the ceiling of seconds over 60
  // **Validates: Requirements 6.4, 20.7**
  it("returns null for negative, NaN, or infinite input", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.double({ min: -1e9, max: -Number.MIN_VALUE, noNaN: true }),
          fc.constantFrom(Number.NaN, Infinity, -Infinity),
        ),
        (seconds) => {
          expect(estimatedMinutes(seconds)).toBeNull();
        },
      ),
      { numRuns: 100 },
    );
  });
});
