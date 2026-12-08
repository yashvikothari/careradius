import { evaluateConstraintSet, type Constraint } from "./constraints";
import { evaluateTypeGroups, type TypeGroupResult } from "./groups";
import { relaxationHint, type Hint } from "./hint";
import { isCritical } from "./minutes";
import type { AnchorType, Board, MinutesMatrix, Status } from "./types";

export { evaluateTypeGroups };
export type { TypeGroupResult };

export type { Hint };

export interface Scenario {
  disabledAnchorId: string;
  passes: boolean;
  failedTypes: AnchorType[];
  reason: "no-backup" | "group-failed" | null;
}

export interface HomeResult {
  status: Status;
  baseline: Constraint[];
  scenarios: Scenario[];
  fragileAnchorIds: string[];
  hint: Hint | null;
}

export interface ScenarioEvaluation {
  passes: boolean;
  groups: TypeGroupResult[];
  constraints: Constraint[];
  reason: Scenario["reason"];
}

type HomeMinutes = Record<string, number | null>;

/** Evaluate the Board with at most one anchor disabled (null = Baseline). */
export function evaluateScenario(
  board: Board,
  homeMinutes: HomeMinutes,
  buffer: number,
  disabledAnchorId: string | null,
): ScenarioEvaluation {
  const constraints = evaluateConstraintSet(board.anchors, homeMinutes, buffer);
  const groups = evaluateTypeGroups(board.anchors, constraints, disabledAnchorId);
  const passes = groups.every((g) => g.passes);
  let reason: Scenario["reason"] = null;
  if (!passes) {
    const disabled = board.anchors.find((a) => a.id === disabledAnchorId);
    const orphaned =
      disabled !== undefined &&
      groups.some((g) => g.type === disabled.type && g.enabledAnchorIds.length === 0);
    reason = orphaned ? "no-backup" : "group-failed";
  }
  return { passes, groups, constraints, reason };
}

export function classifyHome(board: Board, homeMinutes: HomeMinutes, buffer: number): HomeResult {
  const base = evaluateScenario(board, homeMinutes, buffer, null);
  const scenarios: Scenario[] = board.anchors
    .filter((a) => isCritical(a.type))
    .map((a) => {
      const ev = evaluateScenario(board, homeMinutes, buffer, a.id);
      return {
        disabledAnchorId: a.id,
        passes: ev.passes,
        failedTypes: ev.groups.filter((g) => !g.passes).map((g) => g.type),
        reason: ev.reason,
      };
    });
  const status: Status = !base.passes
    ? "Outside_Limits"
    : scenarios.every((s) => s.passes)
      ? "Resilient"
      : "Fragile";
  return {
    status,
    baseline: base.constraints,
    scenarios,
    fragileAnchorIds: scenarios.filter((s) => !s.passes).map((s) => s.disabledAnchorId),
    hint: status === "Outside_Limits" ? relaxationHint(board, homeMinutes, buffer) : null,
  };
}

export function classifyBoard(
  board: Board,
  matrix: MinutesMatrix,
  buffer: number,
): Record<string, HomeResult> {
  const out: Record<string, HomeResult> = {};
  for (const home of board.homes) {
    out[home.id] = classifyHome(board, matrix[home.id] ?? {}, buffer);
  }
  return out;
}
