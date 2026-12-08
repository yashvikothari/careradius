import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { classifyBoard } from "./classify";
import { arbBoardCase } from "./test-arbitraries";
import type { Anchor, AnchorType } from "./types";

/** Independent oracle for the hint kind. */
function expectedHint(anchors: Anchor[], mins: Record<string, number | null>, buffer: number) {
  const need = (a: Anchor): number | null => {
    const est = mins[a.id];
    return est === null || est === undefined ? null : est + buffer - a.allowedMinutes;
  };
  const types = Array.from(new Set(anchors.map((a) => a.type)));
  const failing = types.filter((t) => !anchors.some((a) => a.type === t && (need(a) ?? 1) <= 0));
  if (failing.length === 0) return null;
  if (failing.some((t) => t === "Caregiver" || t === "Hospital")) return { kind: "critical-fails" };

  const infeasible: { type: AnchorType; kind: "exceeds-limit" | "no-route"; ids: string[] }[] = [];
  const relaxFor: Record<string, number> = {};
  for (const t of ["Office", "Park"] as AnchorType[]) {
    if (!failing.includes(t)) continue;
    const ofType = anchors.filter((a) => a.type === t);
    const routed = ofType.filter((a) => need(a) !== null);
    const feasible = routed.filter((a) => a.allowedMinutes + Math.max(1, need(a)!) <= 30);
    if (feasible.length > 0) {
      relaxFor[t] = Math.min(...feasible.map((a) => Math.max(1, need(a)!)));
    } else if (routed.length > 0) {
      infeasible.push({ type: t, kind: "exceeds-limit", ids: routed.map((a) => a.id) });
    } else {
      infeasible.push({ type: t, kind: "no-route", ids: ofType.map((a) => a.id) });
    }
  }
  if (infeasible.length > 0) return { kind: infeasible[0].kind, ids: infeasible[0].ids };
  return { kind: "relax", relaxFor };
}

describe("relaxation hint kinds", () => {
  it("Feature: care-radius-resilience-engine, Property 10: Hint kind follows the failing set", () => {
    // **Validates: Requirements 10.1, 10.2, 10.6, 10.7, 10.10, 10.11**
    fc.assert(
      fc.property(arbBoardCase, ({ board, matrix, buffer }) => {
        const all = classifyBoard(board, matrix, buffer);
        for (const home of board.homes) {
          const res = all[home.id];
          const exp = expectedHint(board.anchors, matrix[home.id], buffer);
          if (res.status !== "Outside_Limits") {
            expect(res.hint).toBeNull();
            expect(exp).toBeNull();
            continue;
          }
          expect(exp).not.toBeNull();
          expect(res.hint).not.toBeNull();
          const hint = res.hint!;
          expect(hint.kind).toBe(exp!.kind);
          if (hint.kind === "relax") {
            const byType: Record<string, number> = {};
            for (const inc of hint.increases) {
              const a = board.anchors.find((x) => x.id === inc.anchorId)!;
              expect(a).toBeDefined();
              expect(byType[a.type]).toBeUndefined(); // one entry per failing group
              byType[a.type] = inc.byMinutes;
              expect(a.allowedMinutes + inc.byMinutes).toBeLessThanOrEqual(30);
            }
            expect(byType).toEqual((exp as { relaxFor: Record<string, number> }).relaxFor);
          } else if (hint.kind === "exceeds-limit" || hint.kind === "no-route") {
            expect((exp as { ids: string[] }).ids).toContain(hint.anchorId);
          }
        }
      }),
      { numRuns: 300 },
    );
  });
});
