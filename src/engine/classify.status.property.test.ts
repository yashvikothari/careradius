import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { classifyBoard, classifyHome } from "./classify";
import { arbBoardCase } from "./test-arbitraries";
import type { Anchor, Board, Status } from "./types";

/** Independent naive oracle. */
function passesAnchor(a: Anchor, est: number | null | undefined, buffer: number): boolean {
  if (est === null || est === undefined) return false;
  return a.allowedMinutes - (est + buffer) >= 0;
}

function scenarioPasses(
  anchors: Anchor[],
  mins: Record<string, number | null>,
  buffer: number,
  disabledId: string | null,
): boolean {
  const types = Array.from(new Set(anchors.map((a) => a.type)));
  for (const t of types) {
    const enabled = anchors.filter((a) => a.type === t && a.id !== disabledId);
    if (!enabled.some((a) => passesAnchor(a, mins[a.id], buffer))) return false;
  }
  return true;
}

function oracle(board: Board, mins: Record<string, number | null>, buffer: number) {
  const { anchors } = board;
  if (!scenarioPasses(anchors, mins, buffer, null)) return { status: "Outside_Limits" as Status, scenarios: 0 };
  const critical = anchors.filter((a) => a.type === "Caregiver" || a.type === "Hospital");
  const allPass = critical.every((a) => scenarioPasses(anchors, mins, buffer, a.id));
  return { status: (allPass ? "Resilient" : "Fragile") as Status, scenarios: critical.length };
}

describe("engine status definitions", () => {
  it("Feature: care-radius-resilience-engine, Property 5: Status matches the definitions", () => {
    // **Validates: Requirements 8.3, 8.4, 8.5, 8.6, 8.7, 8.10, 8.11, 8.12, 8.13, 20.4, 20.12**
    fc.assert(
      fc.property(arbBoardCase, ({ board, matrix, buffer }) => {
        const all = classifyBoard(board, matrix, buffer);
        expect(Object.keys(all).sort()).toEqual(board.homes.map((h) => h.id).sort());
        for (const home of board.homes) {
          const exp = oracle(board, matrix[home.id], buffer);
          const res = all[home.id];
          expect(res.status).toBe(exp.status);
          expect(classifyHome(board, matrix[home.id], buffer).status).toBe(exp.status);
          // Baseline failure is never Resilient/Fragile; no critical anchors means no scenarios.
          expect(res.scenarios.length).toBe(
            board.anchors.filter((a) => a.type === "Caregiver" || a.type === "Hospital").length,
          );
          if (exp.status === "Outside_Limits") expect(res.status).not.toBe("Resilient");
        }
      }),
      { numRuns: 300 },
    );
  });
});
