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

export interface SearchedPlace {
  label: string;
  lon: number;
  lat: number;
}

/** Pure: the action that adds a searched place, or a limit message when the Board is full. */
export function addPlace(
  board: Board,
  place: SearchedPlace,
  kind: "home" | "helper",
): { action: BoardAction; message?: undefined } | { action?: undefined; message: string } {
  const label = [...place.label].slice(0, LIMITS.maxLabel).join("");
  if (kind === "home") {
    if (board.homes.length >= LIMITS.maxHomes) return { message: HOME_LIMIT_MESSAGE };
    return { action: { type: "addHome", home: { label, lon: place.lon, lat: place.lat } } };
  }
  if (board.anchors.length >= LIMITS.maxAnchors) return { message: HELPER_LIMIT_MESSAGE };
  return {
    action: {
      type: "addAnchor",
      anchor: { type: SEARCH_HELPER_TYPE, label, lon: place.lon, lat: place.lat, allowedMinutes: SEARCH_HELPER_MINUTES },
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
