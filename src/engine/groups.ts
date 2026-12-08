import type { Constraint } from "./constraints";
import type { Anchor, AnchorType } from "./types";

export interface TypeGroupResult {
  type: AnchorType;
  enabledAnchorIds: string[];
  passingAnchorIds: string[];
  passes: boolean;
}

const TYPE_ORDER: AnchorType[] = ["Caregiver", "Hospital", "Office", "Park"];

/**
 * One entry per type that has anchors on the Board (in fixed type order).
 * Same-type anchors are alternatives: a group passes when at least one enabled
 * anchor passes. A type with anchors but none enabled fails.
 */
export function evaluateTypeGroups(
  anchors: Anchor[],
  constraints: Constraint[],
  disabledAnchorId: string | null,
): TypeGroupResult[] {
  const passById = new Map(constraints.map((c) => [c.anchorId, c.pass]));
  const groups: TypeGroupResult[] = [];
  for (const type of TYPE_ORDER) {
    const ofType = anchors.filter((a) => a.type === type);
    if (ofType.length === 0) continue;
    const enabledAnchorIds = ofType.filter((a) => a.id !== disabledAnchorId).map((a) => a.id);
    const passingAnchorIds = enabledAnchorIds.filter((id) => passById.get(id) === true);
    groups.push({ type, enabledAnchorIds, passingAnchorIds, passes: passingAnchorIds.length > 0 });
  }
  return groups;
}
