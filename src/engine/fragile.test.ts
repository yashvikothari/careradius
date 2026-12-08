import fc from "fast-check";
import { describe, it, expect } from "vitest";
import { classifyHome, evaluateScenario } from "./classify";
import type { Anchor, AnchorType, Board } from "./types";

const anchorType = fc.constantFrom<AnchorType>("Caregiver", "Hospital", "Office", "Park");
const minutes = fc.integer({ min: 0, max: 120 });

const scenario = fc
  .record({
    specs: fc.array(
      fc.record({
        type: anchorType,
        allowed: minutes,
        est: fc.option(minutes, { nil: null }),
      }),
      { maxLength: 10 },
    ),
    buffer: fc.integer({ min: 0, max: 30 }),
  })
  .map(({ specs, buffer }) => {
    const anchors: Anchor[] = specs.map((s, i) => ({
      id: `a${i}`,
      type: s.type,
      lon: 0,
      lat: 0,
      allowedMinutes: s.allowed,
    }));
    const homeMinutes: Record<string, number | null> = {};
    specs.forEach((s, i) => {
      homeMinutes[`a${i}`] = s.est;
    });
    const board: Board = { anchors, homes: [{ id: "h", lon: 0, lat: 0 }] };
    return { board, homeMinutes, buffer };
  });

// Feature: care-radius-resilience-engine, Property 6: Fragile anchors are the ones whose disabling fails
// **Validates: Requirements 8.8**
describe("Feature: care-radius-resilience-engine, Property 6: Fragile anchors are the ones whose disabling fails", () => {
  it("fragileAnchorIds equals the Caregiver/Hospital anchors whose single-disable scenario fails", () => {
    fc.assert(
      fc.property(scenario, ({ board, homeMinutes, buffer }) => {
        const result = classifyHome(board, homeMinutes, buffer);
        const expected = board.anchors
          .filter((a) => a.type === "Caregiver" || a.type === "Hospital")
          .filter((a) => !evaluateScenario(board, homeMinutes, buffer, a.id).passes)
          .map((a) => a.id);
        expect([...result.fragileAnchorIds].sort()).toEqual([...expected].sort());
      }),
      { numRuns: 200 },
    );
  });
});
