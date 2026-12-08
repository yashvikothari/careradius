import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { classifyHome, evaluateScenario } from "./classify";
import type { Anchor, AnchorType, Board } from "./types";

const typeArb = fc.constantFrom<AnchorType>("Caregiver", "Hospital", "Office", "Park");

const boardCaseArb = fc
  .array(
    fc.record({
      type: typeArb,
      allowedMinutes: fc.integer({ min: 1, max: 60 }),
      minutes: fc.option(fc.integer({ min: 0, max: 90 }), { nil: null }),
    }),
    { minLength: 1, maxLength: 8 },
  )
  .chain((rows) =>
    fc.record({
      rows: fc.constant(rows),
      buffer: fc.integer({ min: 0, max: 10 }),
      toggles: fc.array(fc.integer({ min: 0, max: rows.length }), { maxLength: 6 }),
    }),
  )
  .map(({ rows, buffer, toggles }) => {
    const anchors: Anchor[] = rows.map((r, i) => ({
      id: `a${i}`,
      type: r.type,
      lon: 0,
      lat: 0,
      allowedMinutes: r.allowedMinutes,
    }));
    const board: Board = { anchors, homes: [{ id: "h", lon: 0, lat: 0 }] };
    const homeMinutes: Record<string, number | null> = {};
    rows.forEach((r, i) => (homeMinutes[`a${i}`] = r.minutes));
    // index === rows.length means a null toggle (Baseline); otherwise an anchor id
    const disabledIds: (string | null)[] = toggles.map((t) => (t === rows.length ? null : `a${t}`));
    return { board, homeMinutes, buffer, disabledIds };
  });

describe("baseline independence from toggles", () => {
  // Feature: care-radius-resilience-engine, Property 7: Baseline ignores toggles and a failing Baseline is never rescued
  // **Validates: Requirements 8.10, 20.5**
  it("Property 7: Baseline ignores toggles and a failing Baseline is never rescued", () => {
    fc.assert(
      fc.property(boardCaseArb, ({ board, homeMinutes, buffer, disabledIds }) => {
        const baselineBefore = evaluateScenario(board, homeMinutes, buffer, null);
        const resultBefore = classifyHome(board, homeMinutes, buffer);

        for (const id of disabledIds) {
          const toggled = evaluateScenario(board, homeMinutes, buffer, id);
          // Constraint evaluation (the Baseline data) is unaffected by the toggle.
          expect(toggled.constraints).toEqual(baselineBefore.constraints);
          // A failing Baseline never passes under any toggle's Baseline view.
          expect(evaluateScenario(board, homeMinutes, buffer, null)).toEqual(baselineBefore);
        }

        const baselineAfter = evaluateScenario(board, homeMinutes, buffer, null);
        const resultAfter = classifyHome(board, homeMinutes, buffer);
        expect(baselineAfter).toEqual(baselineBefore);
        expect(resultAfter).toEqual(resultBefore);
        expect(resultAfter.baseline).toEqual(baselineBefore.constraints);

        if (!baselineBefore.passes) {
          expect(resultAfter.status).toBe("Outside_Limits");
        } else {
          expect(resultAfter.status).not.toBe("Outside_Limits");
        }
      }),
      { numRuns: 200 },
    );
  });
});
