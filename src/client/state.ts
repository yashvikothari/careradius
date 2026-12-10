import type { Anchor, AnchorType, Board, Home, MinutesMatrix } from "../engine/types";
import { SAMPLE_BOARD, SAMPLE_MINUTES } from "../sample/sample-board";
import { LIMITS } from "../validation/limits";

export const BUFFER_MIN = 0;
export const BUFFER_MAX = 10;
export const BOARD_CHANGED_MESSAGE = "Board changed, run the live check again";

export interface LiveData {
  isolines: { anchorIndex: number; polygons: number[][][][] }[];
  /** minutes[homeIndex][anchorIndex] */
  minutes: (number | null)[][];
}

export type RequestStatus =
  | { kind: "idle" }
  | { kind: "running" }
  | { kind: "error"; code: string };

export interface BoardState {
  board: Board;
  mode: "sample" | "live";
  buffer: number;
  disabledIds: string[];
  /** In memory only. Never persisted. */
  liveData: LiveData | null;
  request: RequestStatus;
  /** Message such as BOARD_CHANGED_MESSAGE, or null. */
  notice: string | null;
  /** True while the Board is the unmodified bundled sample. */
  isSample: boolean;
  nextId: number;
}

export type AnchorPatch = Partial<Pick<Anchor, "type" | "label" | "lon" | "lat" | "allowedMinutes">>;
export type HomePatch = Partial<Pick<Home, "label" | "lon" | "lat">>;

export type BoardAction =
  | { type: "addAnchor"; anchor: { type: AnchorType; label?: string; lon: number; lat: number; allowedMinutes: number } }
  | { type: "addHome"; home: { label?: string; lon: number; lat: number } }
  | { type: "moveAnchor"; id: string; lon: number; lat: number }
  | { type: "moveHome"; id: string; lon: number; lat: number }
  | { type: "removeAnchor"; id: string }
  | { type: "removeHome"; id: string }
  | { type: "editAnchor"; id: string; patch: AnchorPatch }
  | { type: "editHome"; id: string; patch: HomePatch }
  | { type: "setBuffer"; buffer: number }
  | { type: "toggleDisabled"; id: string }
  | { type: "setScenario"; disabledIds: string[]; buffer: number }
  | { type: "requestStarted" }
  | { type: "requestSucceeded"; liveData: LiveData }
  | { type: "requestFailed"; code: string }
  | { type: "returnToSample" }
  | { type: "resetToSample" }
  | { type: "replaceBoard"; board: Board };

export const HOME_LIMIT_MESSAGE = `You already have ${LIMITS.maxHomes} homes, which is the limit. Remove one first, then add this place.`;
export const HELPER_LIMIT_MESSAGE = `You already have ${LIMITS.maxAnchors} helpers, which is the limit. Remove one first, then add this place.`;
export const SEARCH_HELPER_TYPE: AnchorType = "Caregiver";
export const SEARCH_HELPER_MINUTES = 20;

const HOSPITAL_WORDS = /hospital|clinic|medical|nursing|health|doctor|pharmacy|trauma|apollo|zydus|shalby|sterling|cims|aiims/i;
const OFFICE_WORDS = /office|tech park|business|corporate|it park|campus|school|college/i;

/** Default type and max minutes for a searched helper, guessed from its name. */
export function inferHelperType(label: string): { type: AnchorType; allowedMinutes: number } {
  if (HOSPITAL_WORDS.test(label)) return { type: "Hospital", allowedMinutes: 20 };
  if (OFFICE_WORDS.test(label)) return { type: "Office", allowedMinutes: 30 };
  return { type: SEARCH_HELPER_TYPE, allowedMinutes: SEARCH_HELPER_MINUTES };
}

export interface SearchedPlace {
  label: string;
  lon: number;
  lat: number;
}

/**
 * Short board label from a full OpenStreetMap address: the first two comma-separated parts,
 * trimmed, at most LIMITS.maxLabel characters (code points). The full address stays in search results.
 */
export function shortPlaceLabel(full: string): string {
  const parts = full
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const short = parts.slice(0, 2).join(", ");
  const chars = [...short];
  if (chars.length <= LIMITS.maxLabel) return short;
  return chars.slice(0, LIMITS.maxLabel - 1).join("").trimEnd() + "\u2026";
}

/** "Custom Home 1", "Custom Home 2", ...: the first number not already used by a pin label. */
export function customLabel(existing: (string | undefined)[], prefix: "Custom Home" | "Custom Helper"): string {
  const used = new Set(existing.map((l) => (l ?? "").trim().toLowerCase()));
  let n = 1;
  while (used.has(`${prefix} ${n}`.toLowerCase())) n += 1;
  return `${prefix} ${n}`;
}

/** Pure: the "Rush hour + main caregiver cancels" what-if: first Caregiver unavailable, maximum traffic delay. */
export const RUSH_HOUR_BUFFER = BUFFER_MAX;
export function rushHourScenario(board: Board): { type: "setScenario"; disabledIds: string[]; buffer: number } {
  const main = board.anchors.find((a) => a.type === "Caregiver");
  return { type: "setScenario", disabledIds: main ? [main.id] : [], buffer: RUSH_HOUR_BUFFER };
}

/** Pure: the action that adds a searched place, or a limit message when the Board is full. */
export function addPlace(
  board: Board,
  place: SearchedPlace,
  kind: "home" | "helper",
): { action: BoardAction; message?: undefined } | { action?: undefined; message: string } {
  const label = shortPlaceLabel(place.label);
  if (kind === "home") {
    if (board.homes.length >= LIMITS.maxHomes) return { message: HOME_LIMIT_MESSAGE };
    return { action: { type: "addHome", home: { label, lon: place.lon, lat: place.lat } } };
  }
  if (board.anchors.length >= LIMITS.maxAnchors) return { message: HELPER_LIMIT_MESSAGE };
  return {
    action: {
      type: "addAnchor",
      anchor: { ...inferHelperType(place.label), label, lon: place.lon, lat: place.lat },
    },
  };
}

export function initialState(): BoardState {
  return {
    board: SAMPLE_BOARD,
    mode: "sample",
    buffer: 0,
    disabledIds: [],
    liveData: null,
    request: { kind: "idle" },
    notice: null,
    isSample: true,
    nextId: 1,
  };
}

const validLon = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= -180 && v <= 180;
const validLat = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= -90 && v <= 90;
const validAllowed = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= LIMITS.minAllowed && v <= LIMITS.maxAllowed;
const validLabel = (v: unknown): boolean => v === undefined || (typeof v === "string" && [...v].length <= LIMITS.maxLabel);
const ANCHOR_TYPES: readonly string[] = ["Caregiver", "Hospital", "Office", "Park"];
const validType = (v: unknown): v is AnchorType => typeof v === "string" && ANCHOR_TYPES.includes(v);

/** Applies a Board edit: clears liveData, sets the notice, and leaves Sample_Mode statuses off. */
function withBoard(state: BoardState, board: Board, disabledIds: string[], nextId = state.nextId): BoardState {
  return {
    ...state,
    board,
    disabledIds,
    nextId,
    mode: "sample",
    liveData: null,
    request: { kind: "idle" },
    notice: BOARD_CHANGED_MESSAGE,
    isSample: false,
  };
}

const shallowSame = (a: object, b: object): boolean =>
  (Object.keys(b) as (keyof typeof b)[]).every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);

export function boardReducer(state: BoardState, action: BoardAction): BoardState {
  const { board } = state;
  switch (action.type) {
    case "addAnchor": {
      const a = action.anchor;
      if (board.anchors.length >= LIMITS.maxAnchors) return state;
      if (!validType(a.type) || !validLon(a.lon) || !validLat(a.lat) || !validAllowed(a.allowedMinutes) || !validLabel(a.label)) return state;
      const id = `a${state.nextId}`;
      const anchor: Anchor = { id, type: a.type, lon: a.lon, lat: a.lat, allowedMinutes: a.allowedMinutes };
      if (a.label !== undefined) anchor.label = a.label;
      return withBoard(state, { ...board, anchors: [...board.anchors, anchor] }, state.disabledIds, state.nextId + 1);
    }
    case "addHome": {
      const h = action.home;
      if (board.homes.length >= LIMITS.maxHomes) return state;
      if (!validLon(h.lon) || !validLat(h.lat) || !validLabel(h.label)) return state;
      const home: Home = { id: `h${state.nextId}`, lon: h.lon, lat: h.lat };
      if (h.label !== undefined) home.label = h.label;
      return withBoard(state, { ...board, homes: [...board.homes, home] }, state.disabledIds, state.nextId + 1);
    }
    case "moveAnchor":
      return reducerEditAnchor(state, action.id, { lon: action.lon, lat: action.lat });
    case "editAnchor":
      return reducerEditAnchor(state, action.id, action.patch);
    case "moveHome":
      return reducerEditHome(state, action.id, { lon: action.lon, lat: action.lat });
    case "editHome":
      return reducerEditHome(state, action.id, action.patch);
    case "removeAnchor": {
      if (board.anchors.length <= LIMITS.minAnchors) return state;
      if (!board.anchors.some((a) => a.id === action.id)) return state;
      return withBoard(
        state,
        { ...board, anchors: board.anchors.filter((a) => a.id !== action.id) },
        state.disabledIds.filter((d) => d !== action.id),
      );
    }
    case "removeHome": {
      if (board.homes.length <= LIMITS.minHomes) return state;
      if (!board.homes.some((h) => h.id === action.id)) return state;
      return withBoard(state, { ...board, homes: board.homes.filter((h) => h.id !== action.id) }, state.disabledIds);
    }
    case "setBuffer": {
      const b = action.buffer;
      if (!Number.isInteger(b) || b < BUFFER_MIN || b > BUFFER_MAX || b === state.buffer) return state;
      return { ...state, buffer: b };
    }
    case "toggleDisabled": {
      const anchor = board.anchors.find((a) => a.id === action.id);
      if (!anchor || (anchor.type !== "Caregiver" && anchor.type !== "Hospital")) return state;
      const disabledIds = state.disabledIds.includes(action.id)
        ? state.disabledIds.filter((d) => d !== action.id)
        : [...state.disabledIds, action.id];
      return { ...state, disabledIds };
    }
    case "setScenario": {
      // One-click what-if: replaces the unavailable helpers and the traffic delay together.
      const b = action.buffer;
      if (!Number.isInteger(b) || b < BUFFER_MIN || b > BUFFER_MAX) return state;
      const toggleable = new Set(
        board.anchors.filter((a) => a.type === "Caregiver" || a.type === "Hospital").map((a) => a.id),
      );
      const disabledIds = [...new Set(action.disabledIds)].filter((id) => toggleable.has(id));
      return { ...state, buffer: b, disabledIds };
    }
    case "requestStarted":
      return { ...state, request: { kind: "running" } };
    case "requestSucceeded":
      return { ...state, mode: "live", liveData: action.liveData, request: { kind: "idle" }, notice: null };
    case "requestFailed":
      return { ...state, request: { kind: "error", code: action.code } };
    case "returnToSample":
      return { ...state, mode: "sample", liveData: null, request: { kind: "idle" } };
    case "resetToSample":
      return initialState();
    case "replaceBoard": {
      const { anchors, homes } = action.board;
      if (
        anchors.length < LIMITS.minAnchors ||
        anchors.length > LIMITS.maxAnchors ||
        homes.length < LIMITS.minHomes ||
        homes.length > LIMITS.maxHomes
      ) {
        return state;
      }
      const nextId = Math.max(anchors.length, homes.length, state.nextId) + 1;
      return withBoard(state, action.board, [], nextId);
    }
  }
}

function reducerEditAnchor(state: BoardState, id: string, patch: AnchorPatch): BoardState {
  const current = state.board.anchors.find((a) => a.id === id);
  if (!current) return state;
  if (patch.type !== undefined && !validType(patch.type)) return state;
  if (patch.lon !== undefined && !validLon(patch.lon)) return state;
  if (patch.lat !== undefined && !validLat(patch.lat)) return state;
  if (patch.allowedMinutes !== undefined && !validAllowed(patch.allowedMinutes)) return state;
  if (!validLabel(patch.label)) return state;
  if (shallowSame(current, patch)) return state;
  const anchors = state.board.anchors.map((a) => (a.id === id ? { ...a, ...patch } : a));
  const updated = anchors.find((a) => a.id === id)!;
  const disabledIds =
    updated.type === "Caregiver" || updated.type === "Hospital"
      ? state.disabledIds
      : state.disabledIds.filter((d) => d !== id);
  return withBoard(state, { ...state.board, anchors }, disabledIds);
}

function reducerEditHome(state: BoardState, id: string, patch: HomePatch): BoardState {
  const current = state.board.homes.find((h) => h.id === id);
  if (!current) return state;
  if (patch.lon !== undefined && !validLon(patch.lon)) return state;
  if (patch.lat !== undefined && !validLat(patch.lat)) return state;
  if (!validLabel(patch.label)) return state;
  if (shallowSame(current, patch)) return state;
  const homes = state.board.homes.map((h) => (h.id === id ? { ...h, ...patch } : h));
  return withBoard(state, { ...state.board, homes }, state.disabledIds);
}

/** Submittable only with at least 1 anchor and 1 home (and within maximums). */
export function isSubmittable(state: BoardState): boolean {
  const { anchors, homes } = state.board;
  return (
    anchors.length >= LIMITS.minAnchors &&
    anchors.length <= LIMITS.maxAnchors &&
    homes.length >= LIMITS.minHomes &&
    homes.length <= LIMITS.maxHomes &&
    state.request.kind !== "running"
  );
}

/**
 * Minutes matrix to classify with, or null when no statuses should show
 * (Board edited and no live data for it).
 */
export function activeMatrix(state: BoardState): MinutesMatrix | null {
  if (state.mode === "live" && state.liveData) {
    const m: MinutesMatrix = {};
    state.board.homes.forEach((h, hi) => {
      m[h.id] = {};
      state.board.anchors.forEach((a, ai) => {
        m[h.id][a.id] = state.liveData!.minutes[hi]?.[ai] ?? null;
      });
    });
    return m;
  }
  return state.isSample ? SAMPLE_MINUTES : null;
}
