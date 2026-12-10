import { classifyBoard } from "../engine/classify";
import type { Board, MinutesMatrix } from "../engine/types";
import { SAMPLE_BOARD, SAMPLE_MINUTES } from "../sample/sample-board";
import type { Status } from "../engine/types";
import { STATUS_SHORT } from "./components/copy";
import { homeName } from "./components/labels";

/** Where a summary's minutes came from. "live-reused": live times of the current board, same places. */
export type MinutesBasis = "sample" | "live" | "live-reused" | "none";

export interface HomeDrive {
  id: string;
  name: string;
  lon: number;
  lat: number;
  status: Status;
  /** Fastest drive (minutes, before any traffic delay) from any helper, or null when no route. */
  fastest: number | null;
}

export interface DriveMetrics {
  homes: HomeDrive[];
  /** Mean drive time over every home-helper pair that is on time, rounded; null when none is on time. */
  average: number | null;
}

export interface BoardSummaryView {
  homes: number;
  helpers: number;
  /** Max time limit (minutes) of each helper, in board order. */
  maxMinutes: number[];
  homeNames: string[];
  /** null when no travel times exist for the board. */
  counts: { safe: number; atRisk: number; tooFar: number } | null;
  /** null when no travel times exist for the board. */
  drive: DriveMetrics | null;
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
  if (!minutes) return { ...base, counts: null, drive: null, basis: "none" };
  const results = classifyBoard(board, minutes, buffer);
  const counts = { safe: 0, atRisk: 0, tooFar: 0 };
  const homes: HomeDrive[] = [];
  const onTime: number[] = [];
  for (const h of board.homes) {
    const r = results[h.id];
    const status = r.status;
    if (status === "Resilient") counts.safe += 1;
    else if (status === "Fragile") counts.atRisk += 1;
    else counts.tooFar += 1;
    const times = r.baseline.map((c) => c.estimated).filter((m): m is number => m !== null);
    for (const c of r.baseline) if (c.pass && c.estimated !== null) onTime.push(c.estimated);
    homes.push({
      id: h.id,
      name: homeName(board.homes, h.id),
      lon: h.lon,
      lat: h.lat,
      status,
      fastest: times.length ? Math.min(...times) : null,
    });
  }
  const average = onTime.length ? Math.round(onTime.reduce((s, m) => s + m, 0) / onTime.length) : null;
  return { ...base, counts, drive: { homes, average }, basis };
}

/** Rounded "lon,lat" key (4 decimals, about 11 m), so places still match after a save and reload. */
export const placeKey = (p: { lon: number; lat: number }): string => `${p.lon.toFixed(4)},${p.lat.toFixed(4)}`;

/**
 * Sample minutes for a saved board, keyed by the saved board's own ids, or null. Every home and
 * helper must be at a sample place. Places are matched by rounded coordinates, not by ids, because
 * ids change when a board is saved and loaded again.
 */
export function minutesForSavedBoard(board: Board): MinutesMatrix | null {
  return reuseMinutes(SAMPLE_BOARD, SAMPLE_MINUTES, board);
}

/**
 * Minutes of `from` re-keyed to `to`'s ids, or null unless every home and helper of `to` is at a
 * place of `from` (rounded coordinates; helpers also need the same type, since type sets the drive
 * direction). Max-minute limits may differ: they do not change drive times.
 */
export function reuseMinutes(from: Board, matrix: MinutesMatrix, to: Board): MinutesMatrix | null {
  if (to.homes.length === 0 || to.anchors.length === 0) return null;
  const homeIds = new Map(from.homes.map((h) => [placeKey(h), h.id]));
  const anchorIds = new Map(from.anchors.map((a) => [`${placeKey(a)}|${a.type}`, a.id]));
  const fromAnchor = to.anchors.map((a) => anchorIds.get(`${placeKey(a)}|${a.type}`));
  if (fromAnchor.some((id) => id === undefined)) return null;
  const out: MinutesMatrix = {};
  for (const h of to.homes) {
    const fromHome = homeIds.get(placeKey(h));
    if (!fromHome) return null;
    out[h.id] = {};
    to.anchors.forEach((a, i) => {
      out[h.id][a.id] = matrix[fromHome]?.[fromAnchor[i]!] ?? null;
    });
  }
  return out;
}

const minText = (m: number | null) => (m === null ? "no helper on time" : `${m} min`);

/** "Average drive time: Current 9 min vs Saved 12 min (Current is 3 min faster)" or "Same average drive time: 9 min". */
export function averageLine(current: number | null, saved: number | null): string {
  if (current !== null && current === saved) return `Same average drive time: ${current} min`;
  const base = `Average drive time: Current ${minText(current)} vs Saved ${minText(saved)}`;
  if (current === null || saved === null) return base;
  const d = Math.abs(current - saved);
  return `${base} (${current < saved ? "Current" : "Saved"} is ${d} min faster)`;
}

/** Per-home lines for homes on both boards, matched by name (case-insensitive) or rounded coordinates. */
export function perHomeLines(current: DriveMetrics, saved: DriveMetrics): string[] {
  const fast = (m: number | null) => (m === null ? "no route" : `fastest ${m} min`);
  const lines: string[] = [];
  for (const c of current.homes) {
    const s = saved.homes.find((x) => x.name.trim().toLowerCase() === c.name.trim().toLowerCase() || placeKey(x) === placeKey(c));
    if (!s) continue;
    lines.push(`${c.name}: Current ${STATUS_SHORT[c.status]} (${fast(c.fastest)}) vs Saved ${STATUS_SHORT[s.status]} (${fast(s.fastest)})`);
  }
  return lines;
}

/** Live minutes (minutes[homeIndex][anchorIndex]) keyed by the board's ids. Kept in memory only. */
export function matrixFromLive(board: Board, minutes: (number | null)[][]): MinutesMatrix {
  const out: MinutesMatrix = {};
  board.homes.forEach((h, hi) => {
    out[h.id] = {};
    board.anchors.forEach((a, ai) => {
      out[h.id][a.id] = minutes[hi]?.[ai] ?? null;
    });
  });
  return out;
}

type Counts = NonNullable<BoardSummaryView["counts"]>;
const countsText = (c: Counts) => `${c.safe} Safe, ${c.atRisk} At Risk, ${c.tooFar} Too Far`;

/** "Current: 1 Safe, 1 At Risk, 1 Too Far vs Saved: 2 Safe, 1 At Risk, 0 Too Far" */
export function countsComparison(current: Counts, saved: Counts): string {
  return `Current: ${countsText(current)} vs Saved: ${countsText(saved)}`;
}

export interface TimeLimitChange {
  name: string;
  current: number;
  saved: number;
}

export interface BoardDifferences {
  homesOnlyCurrent: string[];
  homesOnlySaved: string[];
  helpersOnlyCurrent: string[];
  helpersOnlySaved: string[];
  /** Helpers on both boards whose max minutes differ, in current-board order. */
  timeLimitChanges: TimeLimitChange[];
  /** Number of helpers that appear on both boards (same type and name). */
  sharedHelpers: number;
  /** Each board's time-limit range, e.g. "15-20 min", "20 min", or "no helpers". */
  rangeCurrent: string;
  rangeSaved: string;
  /** True only when both boards have the same helpers with identical limits. */
  sameLimits: boolean;
}

/** "15-20 min", "20 min", or "no helpers". */
export function limitRange(board: Board): string {
  if (board.anchors.length === 0) return "no helpers";
  const mins = board.anchors.map((a) => a.allowedMinutes);
  const lo = Math.min(...mins);
  const hi = Math.max(...mins);
  return lo === hi ? `${lo} min` : `${lo}-${hi} min`;
}

const norm = (s: string) => s.trim().toLowerCase();

function onlyIn(a: string[], b: string[]): string[] {
  const other = new Set(b.map(norm));
  return a.filter((n) => !other.has(norm(n)));
}

/** Pure: what differs between two boards. Homes match by name, helpers by type and name (case-insensitive). */
export function boardDifferences(current: Board, saved: Board): BoardDifferences {
  // Names without list positions, so the same places in a different order are not reported.
  const homes = (b: Board) => b.homes.map((h) => h.label?.trim() || homeName(b.homes, h.id));
  const helperName = (a: Board["anchors"][number]) => a.label?.trim() || a.type;
  const helperKey = (a: Board["anchors"][number]) => `${a.type}|${norm(helperName(a))}`;
  const savedByKey = new Map(saved.anchors.map((a) => [helperKey(a), a]));
  const currentKeys = new Set(current.anchors.map(helperKey));
  const timeLimitChanges: TimeLimitChange[] = [];
  for (const a of current.anchors) {
    const s = savedByKey.get(helperKey(a));
    if (s && s.allowedMinutes !== a.allowedMinutes) {
      timeLimitChanges.push({ name: helperName(a), current: a.allowedMinutes, saved: s.allowedMinutes });
    }
  }
  const helpersOnlyCurrent = current.anchors.filter((a) => !savedByKey.has(helperKey(a))).map(helperName);
  const helpersOnlySaved = saved.anchors.filter((a) => !currentKeys.has(helperKey(a))).map(helperName);
  const sharedHelpers = current.anchors.filter((a) => savedByKey.has(helperKey(a))).length;
  const rangeCurrent = limitRange(current);
  const rangeSaved = limitRange(saved);
  return {
    homesOnlyCurrent: onlyIn(homes(current), homes(saved)),
    homesOnlySaved: onlyIn(homes(saved), homes(current)),
    helpersOnlyCurrent,
    helpersOnlySaved,
    timeLimitChanges,
    sharedHelpers,
    rangeCurrent,
    rangeSaved,
    sameLimits:
      sharedHelpers > 0 &&
      timeLimitChanges.length === 0 &&
      helpersOnlyCurrent.length === 0 &&
      helpersOnlySaved.length === 0 &&
      rangeCurrent === rangeSaved,
  };
}
