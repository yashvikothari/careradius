import type { Anchor, AnchorType, Home } from "../../engine/types";

export const ANCHOR_TYPES: AnchorType[] = ["Caregiver", "Hospital", "Office", "Park"];

export function directionRuleText(type: AnchorType): string {
  return type === "Caregiver"
    ? "Drive direction: from the helper to the home"
    : "Drive direction: from the home to the helper";
}

/** Display label: the user's label, else the type plus its position among same-type anchors. */
export function anchorName(anchors: Anchor[], id: string): string {
  const idx = anchors.findIndex((a) => a.id === id);
  if (idx < 0) return id;
  const a = anchors[idx];
  if (a.label) return a.label;
  const n = anchors.slice(0, idx + 1).filter((x) => x.type === a.type).length;
  return `${a.type} ${n}`;
}

export function homeName(homes: Home[], id: string): string {
  const idx = homes.findIndex((h) => h.id === id);
  if (idx < 0) return id;
  return homes[idx].label || `Home ${idx + 1}`;
}
