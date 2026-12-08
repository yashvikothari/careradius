import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { classifyHome } from "./classify";
import { evaluateConstraint, evaluateConstraintSet } from "./constraints";
import { arbBoardCase, arbBuffer } from "./test-arbitraries";

describe("missing routes", () => {
  it("Feature: care-radius-resilience-engine, Property 4: No route fails the constraint", () => {
    // **Validates: Requirements 4.8, 8.11**
    fc.assert(
      fc.property(
        arbBoardCase,
        fc.nat(),
        fc.integer({ min: 0, max: 100 }),
        arbBuffer,
        ({ board, matrix }, pick, allowed, buffer) => {
          // A null estimate never passes and has null margins.
          const c = evaluateConstraint(allowed, null, buffer);
          expect(c.pass).toBe(false);
          expect(c.careMargin).toBeNull();
          expect(c.effectiveMargin).toBeNull();

          // Black out every anchor of one type for one home.
          const home = board.homes[pick % board.homes.length];
          const target = board.anchors[pick % board.anchors.length].type;
          const mins: Record<string, number | null> = { ...matrix[home.id] };
          for (const a of board.anchors) if (a.type === target) mins[a.id] = null;

          const set = evaluateConstraintSet(board.anchors, mins, buffer);
          for (const k of set) {
            const anchor = board.anchors.find((a) => a.id === k.anchorId)!;
            if (anchor.type === target) {
              expect(k.pass).toBe(false);
              expect(k.careMargin).toBeNull();
              expect(k.effectiveMargin).toBeNull();
            }
          }
          expect(classifyHome(board, mins, buffer).status).toBe("Outside_Limits");
        },
      ),
      { numRuns: 200 },
    );
  });
});
