// Lazy-only module: must not be imported from the guest path.
import type { Anchor, AnchorType, Board, Home } from "../engine/types";
import { validateBoardRequest } from "../validation/board-schema";

export const MAX_BOARD_NAME = 80;

export interface SavedBoard {
  version: 1;
  name: string;
  anchors: { type: AnchorType; label?: string; lon: number; lat: number; allowedMinutes: number }[];
  homes: { label?: string; lon: number; lat: number }[];
}

export interface DecodeError {
  ok: false;
  reason: "MALFORMED" | "VERSION" | "NAME" | "INVALID_BOARD";
}

export function isDecodeError(v: Board | DecodeError): v is DecodeError {
  return "ok" in v && (v as DecodeError).ok === false;
}

/** Keeps only user-entered fields: no ids, no provider data. */
export function encodeBoard(board: Board, name: string): SavedBoard {
  return {
    version: 1,
    name,
    anchors: board.anchors.map((a) => {
      const out: SavedBoard["anchors"][number] = {
        type: a.type,
        lon: a.lon,
        lat: a.lat,
        allowedMinutes: a.allowedMinutes,
      };
      if (a.label !== undefined) out.label = a.label;
      return out;
    }),
    homes: board.homes.map((h) => {
      const out: SavedBoard["homes"][number] = { lon: h.lon, lat: h.lat };
      if (h.label !== undefined) out.label = h.label;
      return out;
    }),
  };
}

/** Validates with the validateBoardRequest rules and generates client-side ids. */
export function decodeBoard(s: unknown): Board | DecodeError {
  if (typeof s !== "object" || s === null || Array.isArray(s)) {
    return { ok: false, reason: "MALFORMED" };
  }
  const obj = s as Record<string, unknown>;
  const extra = Object.keys(obj).some((k) => !["version", "name", "anchors", "homes"].includes(k));
  if (extra) return { ok: false, reason: "MALFORMED" };
  if (obj.version !== 1) return { ok: false, reason: "VERSION" };
  if (
    typeof obj.name !== "string" ||
    obj.name.trim().length === 0 ||
    Array.from(obj.name).length > MAX_BOARD_NAME
  ) {
    return { ok: false, reason: "NAME" };
  }
  const result = validateBoardRequest({ anchors: obj.anchors, homes: obj.homes });
  if (!result.ok) return { ok: false, reason: "INVALID_BOARD" };

  const anchors: Anchor[] = result.value.anchors.map((a, i) => {
    const out: Anchor = {
      id: `a${i + 1}`,
      type: a.type,
      lon: a.lon,
      lat: a.lat,
      allowedMinutes: a.allowedMinutes,
    };
    if (a.label !== undefined) out.label = a.label;
    return out;
  });
  const homes: Home[] = result.value.homes.map((h, i) => {
    const out: Home = { id: `h${i + 1}`, lon: h.lon, lat: h.lat };
    if (h.label !== undefined) out.label = h.label;
    return out;
  });
  return { anchors, homes };
}
