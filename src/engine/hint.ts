import { evaluateConstraintSet } from "./constraints";
import { evaluateTypeGroups } from "./groups";
import type { AnchorType, Board } from "./types";

export const MAX_ALLOWED = 30;

export type Hint =
  | { kind: "relax"; increases: { anchorId: string; byMinutes: number }[] }
  | { kind: "critical-fails" }
  | { kind: "exceeds-limit"; anchorId: string }
  | { kind: "no-route"; anchorId: string };

const FLEXIBLE_ORDER: AnchorType[] = ["Office", "Park"];

export function relaxationHint(
  board: Board,
  homeMinutes: Record<string, number | null>,
  buffer: number,
): Hint {
  const constraints = evaluateConstraintSet(board.anchors, homeMinutes, buffer);
  const groups = evaluateTypeGroups(board.anchors, constraints, null);

  if (groups.some((g) => (g.type === "Caregiver" || g.type === "Hospital") && !g.passes)) {
    return { kind: "critical-fails" };
  }

  const byId = new Map(constraints.map((c) => [c.anchorId, c]));
  const increases: { anchorId: string; byMinutes: number }[] = [];

  for (const type of FLEXIBLE_ORDER) {
    const group = groups.find((g) => g.type === type);
    if (!group || group.passes) continue;

    // Candidates in Board order; strict < keeps the first anchor on ties.
    let bestFeasible: { anchorId: string; byMinutes: number } | null = null;
    let bestAny: { anchorId: string; byMinutes: number } | null = null;
    for (const a of board.anchors) {
      if (a.type !== type) continue;
      const margin = byId.get(a.id)?.effectiveMargin ?? null;
      if (margin === null) continue;
      const byMinutes = Math.max(1, -margin);
      if (bestAny === null || byMinutes < bestAny.byMinutes) bestAny = { anchorId: a.id, byMinutes };
      if (a.allowedMinutes + byMinutes <= MAX_ALLOWED) {
        if (bestFeasible === null || byMinutes < bestFeasible.byMinutes) {
          bestFeasible = { anchorId: a.id, byMinutes };
        }
      }
    }

    if (bestFeasible) {
      increases.push(bestFeasible);
    } else if (bestAny) {
      return { kind: "exceeds-limit", anchorId: bestAny.anchorId };
    } else {
      const first = board.anchors.find((a) => a.type === type);
      return { kind: "no-route", anchorId: first ? first.id : "" };
    }
  }

  return { kind: "relax", increases };
}
