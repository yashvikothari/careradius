import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { evaluateScenario } from "./classify";
import { relaxationHint } from "./hint";
import type { Anchor, Board } from "./types";

const flexAnchor = (type: "Office" | "Park", idx: number) =>
  fc
    .record({
      allowed: fc.integer({ min: 5, max: 30 }),
      extra: fc.integer({ min: 1, max: 30 }), // est + buffer exceeds allowed by `extra`
    })
    .map(({ allowed, extra }) => ({ type, idx, allowed, extra }));

const arbCase = fc
  .record({
    type: fc.constantFrom<"Office" | "Park">("Office", "Park"),
    buffer: fc.integer({ min: 0, max: 10 }),
    count: fc.integer({ min: 2, max: 3 }),
  })
  .chain(({ type, buffer, count }) =>
    fc
      .tuple(...Array.from({ length: count }, (_, i) => flexAnchor(type, i)))
      .map((flex) => ({ type, buffer, flex })),
  );

describe("relaxation hint minimality", () => {
  it("Feature: care-radius-resilience-engine, Property 9: Relaxation hint minimality", () => {
    // **Validates: Requirements 10.3, 10.4, 10.8, 10.9, 20.6, 20.13**
    let relaxCount = 0;
    fc.assert(
      fc.property(arbCase, ({ type, buffer, flex }) => {
        const anchors: Anchor[] = [
          { id: "cg", type: "Caregiver", lon: 0, lat: 0, allowedMinutes: 30 },
          { id: "hp", type: "Hospital", lon: 0, lat: 0, allowedMinutes: 30 },
        ];
        const mins: Record<string, number | null> = { cg: 1, hp: 1 };
        for (const f of flex) {
          const id = `f${f.idx}`;
          anchors.push({ id, type, lon: 0, lat: 0, allowedMinutes: f.allowed });
          mins[id] = Math.max(0, f.allowed + f.extra - buffer);
        }
        // Estimated minutes may need to be >= 0; adjust so effective overage stays >= 1.
        const board: Board = { anchors, homes: [{ id: "h", lon: 0, lat: 0 }] };
        const base = evaluateScenario(board, mins, buffer, null);
        fc.pre(!base.passes);

        const hint = relaxationHint(board, mins, buffer);
        if (hint.kind !== "relax") return;
        relaxCount++;

        const apply = (incs: { anchorId: string; byMinutes: number }[]) =>
          anchors.map((a) => {
            const inc = incs.find((i) => i.anchorId === a.id);
            return inc ? { ...a, allowedMinutes: a.allowedMinutes + inc.byMinutes } : a;
          });

        // Applying increases makes Baseline pass (buffer included).
        expect(evaluateScenario({ ...board, anchors: apply(hint.increases) }, mins, buffer, null).passes).toBe(true);

        // Reducing any single increase by 1 makes Baseline fail.
        for (const inc of hint.increases) {
          const reduced = hint.increases.map((i) => (i === inc ? { ...i, byMinutes: i.byMinutes - 1 } : i));
          expect(evaluateScenario({ ...board, anchors: apply(reduced) }, mins, buffer, null).passes).toBe(false);
        }

        // Critical anchors unchanged; only the failing flexible group is touched.
        for (const inc of hint.increases) {
          const a = anchors.find((x) => x.id === inc.anchorId)!;
          expect(a.type).toBe(type);
          expect(inc.byMinutes).toBeGreaterThanOrEqual(1);
          expect(a.allowedMinutes + inc.byMinutes).toBeLessThanOrEqual(30);
        }
        expect(hint.increases.length).toBe(1);

        // Increase equals smallest feasible candidate increase.
        const feasible = anchors
          .filter((a) => a.type === type)
          .map((a) => ({ a, need: Math.max(1, mins[a.id]! + buffer - a.allowedMinutes) }))
          .filter(({ a, need }) => a.allowedMinutes + need <= 30)
          .map(({ need }) => need);
        expect(hint.increases[0].byMinutes).toBe(Math.min(...feasible));
      }),
      { numRuns: 200 },
    );
    expect(relaxCount).toBeGreaterThan(0);
  });
});
