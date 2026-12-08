import type { AnchorType } from "./types";

/** ceil(seconds / 60); null when seconds is negative, NaN, or infinite. */
export const estimatedMinutes = (seconds: number): number | null =>
  Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds / 60) : null;

/** Caregiver routes run Anchor -> Home; all others run Home -> Anchor. */
export const isDirectionFromAnchor = (t: AnchorType): boolean => t === "Caregiver";

/** Critical anchors: Caregiver and Hospital. */
export const isCritical = (t: AnchorType): boolean => t === "Caregiver" || t === "Hospital";
