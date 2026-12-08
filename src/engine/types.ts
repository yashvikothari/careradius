export type AnchorType = "Caregiver" | "Hospital" | "Office" | "Park";

export interface Anchor {
  id: string;
  type: AnchorType;
  label?: string;
  lon: number;
  lat: number;
  allowedMinutes: number;
}

export interface Home {
  id: string;
  label?: string;
  lon: number;
  lat: number;
}

export interface Board {
  anchors: Anchor[];
  homes: Home[];
}

/** minutes[homeId][anchorId]: integer Estimated_Minutes, or null = no route found. */
export type MinutesMatrix = Record<string, Record<string, number | null>>;

export type Status = "Resilient" | "Fragile" | "Outside_Limits";
