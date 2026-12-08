import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { evaluateConstraintSet } from "./constraints";
import { classifyHome } from "./classify";
import type { Anchor, AnchorType, Board, Status } from "./types";

const typeArb = fc.constantFrom<AnchorType>("Caregiver", "Hospital", "Office", "Park");

const boardArb = fc
  .array(
    fc.record({
      type: typeArb,
      allowedMinutes: fc.integer({ min: 1, max: 90 }),
      minutes: fc.option(fc.integer({ min: 0, max: 120 }), { nil: null }),
    }),
    { minLength: 1, maxLength: 8 },
  )
  .map((rows) => {
    const anchors: Anchor[] = rows.map((r, i) => ({
      id: `a${i}`,
      type: r.type,
      lon: 0,
      lat: 0,
      allowedMinutes: r.allowedMinutes,
    }));
    const homeMinutes: Record<string, number | null> = {};
    rows.forEach((r, i) => (homeMinutes[`a${i}`] = r.minutes));
    const board: Board = { anchors, homes: [] };
    return { board, homeMinutes };
  });

const bufferPairArb = fc
  .tuple(fc.integer({ min: 0, max: 60 }), fc.integer({ min: 0, max: 60 }))
  .map(([a, b]) => (a <= b ? [a, b] : [b, a]) as [number, number]);

const rank: Record<Status, number> = { Outside_Limits: 0, Fragile: 1, Resilient: 2 };

describe("Feature: care-radius-resilience-engine, Property 2: Delay buffer monotonicity", () => {
  it("increasing buffer never turns a failing constraint into passing", () => {
    fc.assert(
      fc.property(boardArb, bufferPairArb, ({ board, homeMinutes }, [lo, hi]) => {
        const a = evaluateConstraintSet(board.anchors, homeMinutes, lo);
        const b = evaluateConstraintSet(board.anchors, homeMinutes, hi);
        a.forEach((c, i) => {
          if (!c.pass) expect(b[i].pass).toBe(false);
        });
      }),
      { numRuns: 200 },
    );
  });

  it("status never improves as buffer rises; Baseline-failing homes stay failing", () => {
    fc.assert(
      fc.property(boardArb, bufferPairArb, ({ board, homeMinutes }, [lo, hi]) => {
        const a = classifyHome(board, homeMinutes, lo);
        const b = classifyHome(board, homeMinutes, hi);
        expect(rank[b.status]).toBeLessThanOrEqual(rank[a.status]);
        if (a.status === "Outside_Limits") expect(b.status).toBe("Outside_Limits");
      }),
      { numRuns: 200 },
    );
  });
});

// **Validates: Requirements 9.7, 20.3**
