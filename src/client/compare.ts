import { classifyBoard } from "../engine/classify";
import type { Board, MinutesMatrix } from "../engine/types";
import { SAMPLE_BOARD, SAMPLE_MINUTES } from "../sample/sample-board";
import { homeName } from "./components/labels";

export type MinutesBasis = "sample" | "live" | "none";

export interface BoardSummaryView {
  homes: number;
  helpers: number;
  /** Max time limit (minutes) of each helper, in board order. */
  maxMinutes: number[];
  homeNames: string[];
  /** null when no travel times exist for the board. */
  counts: { safe: number; atRisk: number; tooFar: number } | null;
  basis: MinutesBasis;
}

/**
 * Summarizes a Board with the existing engine only. With minutes === null the
 * counts are null and the basis is "none". `basis` labels where non-null
 * minutes came from (default "sample").
 */
export function summarizeBoard(
  board: Board,
  minutes: MinutesMatrix | null,
  buffer: number,
  basis: Exclude<MinutesBasis, "none"> = "sample",
): BoardSummaryView {
  const base = {
    homes: board.homes.length,
    helpers: board.anchors.length,
    maxMinutes: board.anchors.map((a) => a.allowedMinutes),
    homeNames: board.homes.map((h) => homeName(board.homes, h.id)),
  };
  if (!minutes) return { ...base, counts: null, basis: "none" };
  const results = classifyBoard(board, minutes, buffer);
  const counts = { safe: 0, atRisk: 0, tooFar: 0 };
  for (const h of board.homes) {
    const status = results[h.id].status;
    if (status === "Resilient") counts.safe += 1;
    else if (status === "Fragile") counts.atRisk += 1;
    else counts.tooFar += 1;
  }
  return { ...base, counts, basis };
}

/**
 * Sample minutes for a saved board, or null. Only when every home and helper
 * is the same place (id, lon, lat) as in the bundled sample data.
 */
export function minutesForSavedBoard(board: Board): MinutesMatrix | null {
  const sameHomes = board.homes.every((h) =>
    SAMPLE_BOARD.homes.some((s) => s.id === h.id && s.lon === h.lon && s.lat === h.lat),
  );
  const sameAnchors = board.anchors.every((a) =>
    SAMPLE_BOARD.anchors.some((s) => s.id === a.id && s.lon === a.lon && s.lat === a.lat),
  );
  if (!sameHomes || !sameAnchors) return null;
  return SAMPLE_MINUTES;
}
