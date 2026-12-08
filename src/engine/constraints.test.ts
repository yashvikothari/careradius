import fc from "fast-check";
import { describe, it, expect } from "vitest";
import { evaluateConstraint, evaluateConstraintSet } from "./constraints";
import type { Anchor } from "./types";

// Feature: care-radius-resilience-engine, Property 1: Margin arithmetic and constraint pass
// **Validates: Requirements 9.1, 9.4, 9.6, 9.8, 20.2**
describe("Feature: care-radius-resilience-engine, Property 1: Margin arithmetic and constraint pass", () => {
  const minutes = fc.integer({ min: 0, max: 600 });
  const buffer = fc.integer({ min: 0, max: 30 });

  it("computes margins and pass for non-null estimates", () => {
    fc.assert(
      fc.property(minutes, minutes, buffer, (allowed, estimated, b) => {
        const c = evaluateConstraint(allowed, estimated, b);
        expect(c.careMargin).toBe(allowed - estimated);
        expect(c.effectiveMargin).toBe(allowed - (estimated + b));
        expect(c.pass).toBe(allowed - (estimated + b) >= 0);
      }),
      { numRuns: 200 },
    );
  });

  it("buffer 0 gives effectiveMargin equal to careMargin", () => {
    fc.assert(
      fc.property(minutes, minutes, (allowed, estimated) => {
        const c = evaluateConstraint(allowed, estimated, 0);
        expect(c.effectiveMargin).toBe(c.careMargin);
      }),
      { numRuns: 100 },
    );
  });

  it("null estimate gives null margins and pass=false", () => {
    fc.assert(
      fc.property(minutes, buffer, (allowed, b) => {
        const c = evaluateConstraint(allowed, null, b);
        expect(c.careMargin).toBeNull();
        expect(c.effectiveMargin).toBeNull();
        expect(c.pass).toBe(false);
      }),
      { numRuns: 100 },
    );
  });

  it("evaluateConstraintSet applies the same rules per anchor, missing = no route", () => {
    const entry = fc.record({
      allowed: minutes,
      est: fc.option(minutes, { nil: null }),
      missing: fc.boolean(),
    });
    fc.assert(
      fc.property(fc.array(entry, { maxLength: 8 }), buffer, (entries, b) => {
        const anchors: Anchor[] = entries.map((e, i) => ({
          id: `a${i}`,
          type: "Caregiver",
          lon: 0,
          lat: 0,
          allowedMinutes: e.allowed,
        }));
        const home: Record<string, number | null> = {};
        entries.forEach((e, i) => {
          if (!e.missing) home[`a${i}`] = e.est;
        });
        const out = evaluateConstraintSet(anchors, home, b);
        expect(out).toHaveLength(anchors.length);
        out.forEach((c, i) => {
          const est = entries[i].missing ? null : entries[i].est;
          expect(c.anchorId).toBe(`a${i}`);
          expect(c).toMatchObject(evaluateConstraint(entries[i].allowed, est, b));
          if (est === null) expect(c.pass).toBe(false);
          else expect(c.pass).toBe(entries[i].allowed - (est + b) >= 0);
        });
      }),
      { numRuns: 100 },
    );
  });
});
