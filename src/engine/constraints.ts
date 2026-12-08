import type { Anchor } from "./types";

export interface Constraint {
  anchorId: string;
  allowed: number;
  estimated: number | null;
  /** allowed - estimated */
  careMargin: number | null;
  /** allowed - (estimated + buffer) */
  effectiveMargin: number | null;
  /** effectiveMargin !== null && effectiveMargin >= 0 */
  pass: boolean;
}

export type ConstraintCore = Omit<Constraint, "anchorId">;

/** Integer arithmetic only. A null estimate (no route) gives null margins and never passes. */
export function evaluateConstraint(
  allowed: number,
  estimated: number | null,
  buffer: number,
): ConstraintCore {
  if (estimated === null) {
    return { allowed, estimated: null, careMargin: null, effectiveMargin: null, pass: false };
  }
  const careMargin = allowed - estimated;
  const effectiveMargin = allowed - (estimated + buffer);
  return { allowed, estimated, careMargin, effectiveMargin, pass: effectiveMargin >= 0 };
}

/** One Constraint per anchor. An anchor missing from homeMinutes is treated as no route. */
export function evaluateConstraintSet(
  anchors: Anchor[],
  homeMinutes: Record<string, number | null>,
  buffer: number,
): Constraint[] {
  return anchors.map((a) => ({
    anchorId: a.id,
    ...evaluateConstraint(a.allowedMinutes, homeMinutes[a.id] ?? null, buffer),
  }));
}
