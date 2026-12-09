// Lazy-only module: must not be imported from the guest path.
import type { Board } from "../engine/types";
import { LIMITS } from "../validation/limits";
import { fail, getBackend, succeed, type PersistenceCode, type PersistenceResult } from "./backend";
import { decodeBoard, encodeBoard, isDecodeError, type SavedBoard } from "./board-codec";

export interface BoardSummary {
  id: number;
  name: string;
  createdAt: string;
}

export interface LoadedBoard {
  id: number;
  name: string;
  board: Board;
}

/** Upper bound on listed boards, to keep one request small. */
export const MAX_LISTED_BOARDS = 100;

interface DbError {
  code?: string;
  status?: number;
}

/** Maps a provider error to a code. Provider text is never surfaced. */
function codeForError(error: unknown, status?: number): PersistenceCode {
  const e = (error ?? {}) as DbError;
  if (e.code === "42501" || status === 401 || status === 403) return "NOT_SIGNED_IN";
  return "UNAVAILABLE";
}

const isId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

export async function listBoards(): Promise<PersistenceResult<BoardSummary[]>> {
  const backend = getBackend();
  if (!backend) return fail("UNAVAILABLE");
  try {
    const { data, error, status } = await backend
      .from("boards")
      .select("id,name,created_at")
      .order("created_at", { ascending: false })
      .limit(MAX_LISTED_BOARDS);
    if (error) return fail(codeForError(error, status));
    const rows: unknown[] = Array.isArray(data) ? data : [];
    const out: BoardSummary[] = [];
    for (const r of rows) {
      const row = r as { id?: unknown; name?: unknown; created_at?: unknown };
      if (isId(row.id) && typeof row.name === "string" && typeof row.created_at === "string") {
        out.push({ id: row.id, name: row.name, createdAt: row.created_at });
      }
    }
    return succeed(out);
  } catch {
    return fail("UNAVAILABLE");
  }
}

/**
 * Saves a Board. Writes the boards row first, then anchors and homes.
 * `owner_id` is never sent: the database default and RLS own it.
 * On a child failure the new board row is removed (children cascade).
 */
export async function saveBoard(board: Board, name: string): Promise<PersistenceResult<{ id: number }>> {
  const backend = getBackend();
  if (!backend) return fail("UNAVAILABLE");

  const encoded = encodeBoard(board, name.trim());
  const checked = decodeBoard(encoded);
  if (isDecodeError(checked)) return fail("INVALID_BOARD");
  if (
    encoded.anchors.length < LIMITS.minAnchors ||
    encoded.anchors.length > LIMITS.maxAnchors ||
    encoded.homes.length < LIMITS.minHomes ||
    encoded.homes.length > LIMITS.maxHomes
  ) {
    return fail("INVALID_BOARD");
  }

  let boardId: number | null = null;
  try {
    const head = await backend.from("boards").insert({ name: encoded.name }).select("id").single();
    if (head.error) return fail(codeForError(head.error, head.status));
    const id = (head.data as { id?: unknown } | null)?.id;
    if (!isId(id)) return fail("UNAVAILABLE");
    boardId = id;

    const anchorRows = encoded.anchors.map((a, position) => ({
      board_id: id,
      position,
      anchor_type: a.type,
      label: a.label ?? null,
      lon: a.lon,
      lat: a.lat,
      allowed_minutes: a.allowedMinutes,
    }));
    const anchors = await backend.from("board_anchors").insert(anchorRows);
    if (anchors.error) throw new Error("anchors");

    const homeRows = encoded.homes.map((h, position) => ({
      board_id: id,
      position,
      label: h.label ?? null,
      lon: h.lon,
      lat: h.lat,
    }));
    const homes = await backend.from("board_homes").insert(homeRows);
    if (homes.error) throw new Error("homes");

    return succeed({ id });
  } catch {
    if (boardId !== null) {
      try {
        await backend.from("boards").delete().eq("id", boardId);
      } catch {
        // best effort cleanup
      }
    }
    return fail("UNAVAILABLE");
  }
}

/** Loads a Board. A row set that fails decoding is reported as INVALID_BOARD. */
export async function loadBoard(id: number): Promise<PersistenceResult<LoadedBoard>> {
  const backend = getBackend();
  if (!backend) return fail("UNAVAILABLE");
  if (!isId(id)) return fail("NOT_FOUND");
  try {
    const head = await backend.from("boards").select("id,name").eq("id", id).maybeSingle();
    if (head.error) return fail(codeForError(head.error, head.status));
    if (!head.data) return fail("NOT_FOUND");

    const anchors = await backend
      .from("board_anchors")
      .select("anchor_type,label,lon,lat,allowed_minutes")
      .eq("board_id", id)
      .order("position", { ascending: true });
    if (anchors.error) return fail(codeForError(anchors.error, anchors.status));

    const homes = await backend
      .from("board_homes")
      .select("label,lon,lat")
      .eq("board_id", id)
      .order("position", { ascending: true });
    if (homes.error) return fail(codeForError(homes.error, homes.status));

    const saved = {
      version: 1,
      name: (head.data as { name?: unknown }).name,
      anchors: (Array.isArray(anchors.data) ? anchors.data : []).map((r: Record<string, unknown>) => {
        const a: Record<string, unknown> = {
          type: r.anchor_type,
          lon: r.lon,
          lat: r.lat,
          allowedMinutes: r.allowed_minutes,
        };
        if (r.label !== null && r.label !== undefined) a.label = r.label;
        return a;
      }),
      homes: (Array.isArray(homes.data) ? homes.data : []).map((r: Record<string, unknown>) => {
        const h: Record<string, unknown> = { lon: r.lon, lat: r.lat };
        if (r.label !== null && r.label !== undefined) h.label = r.label;
        return h;
      }),
    } as unknown as SavedBoard;

    const decoded = decodeBoard(saved);
    if (isDecodeError(decoded)) return fail("INVALID_BOARD");
    return succeed({ id, name: saved.name, board: decoded });
  } catch {
    return fail("UNAVAILABLE");
  }
}

/** Deletes a board. Anchors and homes go with it through ON DELETE CASCADE. */
export async function deleteBoard(id: number): Promise<PersistenceResult<null>> {
  const backend = getBackend();
  if (!backend) return fail("UNAVAILABLE");
  if (!isId(id)) return fail("NOT_FOUND");
  try {
    const { data, error, status } = await backend.from("boards").delete().eq("id", id).select("id");
    if (error) return fail(codeForError(error, status));
    if (!Array.isArray(data) || data.length === 0) return fail("NOT_FOUND");
    return succeed(null);
  } catch {
    return fail("UNAVAILABLE");
  }
}
