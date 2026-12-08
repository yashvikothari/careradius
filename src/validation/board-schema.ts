import { LIMITS } from "./limits";

export type RuleCode =
  | "ANCHOR_COUNT"
  | "HOME_COUNT"
  | "ALLOWED_MINUTES"
  | "COORDINATE"
  | "ANCHOR_TYPE"
  | "LABEL_LENGTH"
  | "UNKNOWN_FIELD"
  | "BODY_TOO_LARGE"
  | "MALFORMED";

export type WireAnchorType = "Caregiver" | "Hospital" | "Office" | "Park";

export interface WireAnchor {
  type: WireAnchorType;
  label?: string;
  lon: number;
  lat: number;
  allowedMinutes: number;
}

export interface WireHome {
  label?: string;
  lon: number;
  lat: number;
}

export interface WireBoard {
  anchors: WireAnchor[];
  homes: WireHome[];
}

export interface LiveResponse {
  isolines: { anchorIndex: number; polygons: number[][][][] }[];
  minutes: (number | null)[][];
}

export type ValidationResult =
  | { ok: true; value: WireBoard }
  | { ok: false; rule: RuleCode; path: string };

const MESSAGES: Record<RuleCode, string> = {
  ANCHOR_COUNT: "A board needs between 1 and 5 anchors.",
  HOME_COUNT: "A board needs between 1 and 3 homes.",
  ALLOWED_MINUTES: "Allowed minutes must be a whole number from 1 to 30.",
  COORDINATE: "Coordinates must be valid longitude (-180 to 180) and latitude (-90 to 90) numbers.",
  ANCHOR_TYPE: "Anchor type must be Caregiver, Hospital, Office, or Park.",
  LABEL_LENGTH: "Labels must be a string of at most 40 characters.",
  UNKNOWN_FIELD: "The request contains a field that is not allowed.",
  BODY_TOO_LARGE: "The request is too large.",
  MALFORMED: "The request is not a valid board.",
};

export function ruleMessage(rule: RuleCode): string {
  return MESSAGES[rule];
}

const ANCHOR_TYPES: readonly string[] = ["Caregiver", "Hospital", "Office", "Park"];

type Fail = { ok: false; rule: RuleCode; path: string };
const fail = (rule: RuleCode, path: string): Fail => ({ ok: false, rule, path });

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function byteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

/** Returns the first key not in `allowed`, or undefined. */
function unknownKey(obj: Record<string, unknown>, allowed: readonly string[]): string | undefined {
  return Object.keys(obj).find((k) => !allowed.includes(k));
}

function checkLabel(obj: Record<string, unknown>, path: string): Fail | null {
  if (!("label" in obj) || obj.label === undefined) return null;
  const l = obj.label;
  if (typeof l !== "string") return fail("MALFORMED", `${path}.label`);
  if (Array.from(l).length > LIMITS.maxLabel) return fail("LABEL_LENGTH", `${path}.label`);
  return null;
}

function checkCoords(obj: Record<string, unknown>, path: string): Fail | null {
  const { lon, lat } = obj;
  if (typeof lon !== "number" || !Number.isFinite(lon) || lon < -180 || lon > 180) {
    return fail("COORDINATE", `${path}.lon`);
  }
  if (typeof lat !== "number" || !Number.isFinite(lat) || lat < -90 || lat > 90) {
    return fail("COORDINATE", `${path}.lat`);
  }
  return null;
}

/**
 * Validates a Board request. `input` may be a raw JSON string (the body size
 * is then checked in bytes and the string is parsed) or an already parsed value.
 * Pure: no I/O, usable on client and server. Never echoes input values.
 */
export function validateBoardRequest(input: unknown): ValidationResult {
  let data: unknown = input;
  if (typeof input === "string") {
    if (byteLength(input) > LIMITS.maxBodyBytes) return fail("BODY_TOO_LARGE", "");
    try {
      data = JSON.parse(input);
    } catch {
      return fail("MALFORMED", "");
    }
  } else {
    let serialized: string | undefined;
    try {
      serialized = JSON.stringify(input);
    } catch {
      return fail("MALFORMED", "");
    }
    if (serialized !== undefined && byteLength(serialized) > LIMITS.maxBodyBytes) {
      return fail("BODY_TOO_LARGE", "");
    }
  }

  if (!isPlainObject(data)) return fail("MALFORMED", "");
  const extraTop = unknownKey(data, ["anchors", "homes"]);
  if (extraTop !== undefined) return fail("UNKNOWN_FIELD", "");
  if (!Array.isArray(data.anchors)) return fail("MALFORMED", "anchors");
  if (!Array.isArray(data.homes)) return fail("MALFORMED", "homes");
  if (data.anchors.length < LIMITS.minAnchors || data.anchors.length > LIMITS.maxAnchors) {
    return fail("ANCHOR_COUNT", "anchors");
  }
  if (data.homes.length < LIMITS.minHomes || data.homes.length > LIMITS.maxHomes) {
    return fail("HOME_COUNT", "homes");
  }

  const anchors: WireAnchor[] = [];
  for (let i = 0; i < data.anchors.length; i++) {
    const a: unknown = data.anchors[i];
    const path = `anchors[${i}]`;
    if (!isPlainObject(a)) return fail("MALFORMED", path);
    if (unknownKey(a, ["type", "label", "lon", "lat", "allowedMinutes"]) !== undefined) {
      return fail("UNKNOWN_FIELD", path);
    }
    if (typeof a.type !== "string" || !ANCHOR_TYPES.includes(a.type)) {
      return fail("ANCHOR_TYPE", `${path}.type`);
    }
    const labelErr = checkLabel(a, path);
    if (labelErr) return labelErr;
    const coordErr = checkCoords(a, path);
    if (coordErr) return coordErr;
    const m = a.allowedMinutes;
    if (
      typeof m !== "number" ||
      !Number.isInteger(m) ||
      m < LIMITS.minAllowed ||
      m > LIMITS.maxAllowed
    ) {
      return fail("ALLOWED_MINUTES", `${path}.allowedMinutes`);
    }
    const out: WireAnchor = {
      type: a.type as WireAnchorType,
      lon: a.lon as number,
      lat: a.lat as number,
      allowedMinutes: m,
    };
    if (typeof a.label === "string") out.label = a.label;
    anchors.push(out);
  }

  const homes: WireHome[] = [];
  for (let i = 0; i < data.homes.length; i++) {
    const h: unknown = data.homes[i];
    const path = `homes[${i}]`;
    if (!isPlainObject(h)) return fail("MALFORMED", path);
    if (unknownKey(h, ["label", "lon", "lat"]) !== undefined) return fail("UNKNOWN_FIELD", path);
    const labelErr = checkLabel(h, path);
    if (labelErr) return labelErr;
    const coordErr = checkCoords(h, path);
    if (coordErr) return coordErr;
    const out: WireHome = { lon: h.lon as number, lat: h.lat as number };
    if (typeof h.label === "string") out.label = h.label;
    homes.push(out);
  }

  return { ok: true, value: { anchors, homes } };
}
