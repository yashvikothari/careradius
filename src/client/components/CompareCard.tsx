"use client";

import { useMemo, useState } from "react";
import type { Board, MinutesMatrix, Status } from "../../engine/types";
import type { LiveOutcome } from "../live-client";
import {
  averageLine,
  boardDifferences,
  countsComparison,
  matrixFromLive,
  minutesForSavedBoard,
  perHomeLines,
  reuseMinutes,
  summarizeBoard,
  type BoardDifferences,
  type BoardSummaryView,
  type MinutesBasis,
} from "../compare";
import { LIVE_CHECK_AFTER_SWITCH, STATUS_LABEL } from "./copy";
import { PAUSED_MESSAGE, timeUntil } from "./LiveCheckButton";

const ICON: Record<Status, string> = { Resilient: "\u2714", Fragile: "\u26A0", Outside_Limits: "\u2716" };

export const NO_TRAVEL_TIMES_MESSAGE = "No travel times were available, so only the structure is compared.";
export const CHECK_SAVED_LABEL = "Check live times for this saved board";
export const CHECK_CURRENT_LABEL = "Check live times for current board";
export const CHECK_SAVED_PRIVACY =
  "This sends the saved board's coordinates to Amazon Location Service. The times stay in this browser tab only and are not saved.";

export function basisLabel(basis: MinutesBasis): string {
  if (basis === "sample") return "Sample times";
  if (basis === "live") return "Live road drive times";
  if (basis === "live-reused") return "Live road drive times (same places as the current board)";
  return NO_TRAVEL_TIMES_MESSAGE;
}

/** Plain message for a failed saved-board live check. */
export function savedCheckMessage(out: Exclude<LiveOutcome, { kind: "success" }>): string {
  switch (out.kind) {
    case "rate-limited":
      return `You reached the live check limit. Try again ${timeUntil(out.resetsAt)}.`;
    case "paused":
      return PAUSED_MESSAGE;
    case "rate-limit-unavailable":
      return "Live checks are unavailable right now.";
    case "invalid":
    case "error":
      return out.message;
  }
}

interface Props {
  current: { board: Board; minutes: MinutesMatrix | null; basis: "sample" | "live" };
  buffer: number;
  saved: { name: string; board: Board };
  onSwitch: () => void;
  onClose: () => void;
  /** Runs the main live check for the current board. The button shows only when this is given. */
  onCheckCurrent?: () => void;
  /** True while the main live check runs. */
  currentChecking?: boolean;
}

function Side({
  id,
  title,
  summary,
  children,
}: {
  id: string;
  title: string;
  summary: BoardSummaryView;
  children?: React.ReactNode;
}) {
  const rows: [Status, number | null][] = [
    ["Resilient", summary.counts?.safe ?? null],
    ["Fragile", summary.counts?.atRisk ?? null],
    ["Outside_Limits", summary.counts?.tooFar ?? null],
  ];
  return (
    <section aria-labelledby={id} className="compare-card__side" data-side={id}>
      <h3 id={id}>{title}</h3>
      <p className="compare-card__basis">{basisLabel(summary.basis)}</p>
      {summary.counts && (
        <ul aria-label={`${title} status counts`} className="compare-card__counts">
          {rows.map(([s, n]) => (
            <li key={s}>
              <span className="compare-card__badge">
                <span aria-hidden="true">{ICON[s]}</span>
                <span>
                  {STATUS_LABEL[s]}: {n}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <ul aria-label={`${title} structure`} className="compare-card__structure">
        <li>Homes: {summary.homes}</li>
        <li>Helpers: {summary.helpers}</li>
        <li>Time limits (minutes): {summary.maxMinutes.join(", ")}</li>
      </ul>
      <p id={`${id}-homes`}>Home list:</p>
      <ul aria-labelledby={`${id}-homes`}>
        {summary.homeNames.map((n, i) => (
          <li key={i}>{n}</li>
        ))}
      </ul>
      {children}
    </section>
  );
}

const list = (names: string[]) => (names.length ? names.join(", ") : "none");

function DriveComparison({ current, saved }: { current: BoardSummaryView; saved: BoardSummaryView }) {
  if (!current.drive || !saved.drive) {
    return (
      <p className="compare-card__drive-missing">
        Drive time comparison needs travel times for both boards. Use the live time buttons above.
      </p>
    );
  }
  const lines = perHomeLines(current.drive, saved.drive);
  return (
    <section aria-labelledby="compare-drive" className="compare-card__drive">
      <h4 id="compare-drive">Drive time comparison</h4>
      <p className="compare-card__line">{averageLine(current.drive.average, saved.drive.average)}</p>
      {lines.length > 0 ? (
        <ul aria-label="Drive time per home">
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      ) : (
        <p>No home is on both boards, so only the averages are compared.</p>
      )}
    </section>
  );
}

function Differences({ diff, current, saved }: { diff: BoardDifferences; current: BoardSummaryView; saved: BoardSummaryView }) {
  const same =
    diff.homesOnlyCurrent.length +
      diff.homesOnlySaved.length +
      diff.helpersOnlyCurrent.length +
      diff.helpersOnlySaved.length +
      diff.timeLimitChanges.length ===
    0;
  return (
    <section aria-labelledby="compare-diff" className="compare-card__diff">
      <h3 id="compare-diff">What is different</h3>
      <DriveComparison current={current} saved={saved} />
      {same && <p>Both boards have the same homes, helpers and time limits.</p>}
      <ul aria-label="Differences between the boards">
        <li>Homes only in current: {list(diff.homesOnlyCurrent)}</li>
        <li>Homes only in saved: {list(diff.homesOnlySaved)}</li>
        <li>Helpers only in current: {list(diff.helpersOnlyCurrent)}</li>
        <li>Helpers only in saved: {list(diff.helpersOnlySaved)}</li>
        {diff.sameLimits && <li>Max minutes: the same for every helper on both boards</li>}
        {diff.timeLimitChanges.map((c) => (
          <li key={c.name}>
            {c.name}: {c.current} min vs {c.saved} min
          </li>
        ))}
        {!diff.sameLimits && (
          <li>
            Time limits: Current {diff.rangeCurrent} vs Saved {diff.rangeSaved}
          </li>
        )}
      </ul>
    </section>
  );
}

export function CompareCard({ current, buffer, saved, onSwitch, onClose, onCheckCurrent, currentChecking = false }: Props) {
  // Live minutes for the saved board live in this component's state only (never stored or persisted).
  const [savedLive, setSavedLive] = useState<{ board: Board; minutes: MinutesMatrix } | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState("");
  const live = savedLive && savedLive.board === saved.board ? savedLive.minutes : null;
  // Same places as a current board that already has live times: reuse them, with no extra API call.
  const reused = useMemo(
    () =>
      !live && current.basis === "live" && current.minutes
        ? reuseMinutes(current.board, current.minutes, saved.board)
        : null,
    [live, current.basis, current.minutes, current.board, saved.board],
  );

  const currentSummary = useMemo(
    () => summarizeBoard(current.board, current.minutes, buffer, current.basis),
    [current.board, current.minutes, current.basis, buffer],
  );
  const savedSummary = useMemo(() => {
    if (live) return summarizeBoard(saved.board, live, buffer, "live");
    if (reused) return summarizeBoard(saved.board, reused, buffer, "live-reused");
    return summarizeBoard(saved.board, minutesForSavedBoard(saved.board), buffer, "sample");
  }, [saved.board, live, reused, buffer]);
  const diff = useMemo(() => boardDifferences(current.board, saved.board), [current.board, saved.board]);
  const savedHasLive = savedSummary.basis === "live" || savedSummary.basis === "live-reused";

  async function checkSaved() {
    const board = saved.board;
    setChecking(true);
    setCheckError("");
    try {
      const { runLiveCheck } = await import("../live-client");
      const out = await runLiveCheck(board);
      if (out.kind === "success") setSavedLive({ board, minutes: matrixFromLive(board, out.data.minutes) });
      else setCheckError(savedCheckMessage(out));
    } catch {
      setCheckError("The live check for this saved board could not be completed.");
    } finally {
      setChecking(false);
    }
  }

  return (
    <section aria-labelledby="compare-heading" className="card compare-card">
      <div className="compare-card__header">
        <h2 id="compare-heading">Comparing: Current Board vs {saved.name}</h2>
        <button type="button" onClick={onClose}>
          Close compare
        </button>
      </div>
      <div className="compare-card__grid">
        <Side id="compare-current" title="Current Board" summary={currentSummary}>
          {current.minutes === null && onCheckCurrent && (
            <button type="button" onClick={onCheckCurrent} disabled={currentChecking} aria-busy={currentChecking}>
              {currentChecking ? "Checking live times..." : CHECK_CURRENT_LABEL}
            </button>
          )}
        </Side>
        <Side id="compare-saved" title={`Saved Board ("${saved.name}")`} summary={savedSummary}>
          {!savedHasLive && (
            <div className="compare-card__live">
              {savedSummary.counts === null && <p className="compare-card__note">{LIVE_CHECK_AFTER_SWITCH}</p>}
              <button type="button" onClick={checkSaved} disabled={checking} aria-busy={checking}>
                {checking ? "Checking live times..." : CHECK_SAVED_LABEL}
              </button>
              <p className="compare-card__privacy">{CHECK_SAVED_PRIVACY}</p>
              {checkError && <p role="alert">{checkError}</p>}
            </div>
          )}
        </Side>
      </div>
      {currentSummary.counts && savedSummary.counts && (
        <p className="compare-card__line">{countsComparison(currentSummary.counts, savedSummary.counts)}</p>
      )}
      <Differences diff={diff} current={currentSummary} saved={savedSummary} />
      <div className="compare-card__actions">
        <button type="button" onClick={onSwitch}>
          Switch to this board
        </button>
      </div>
    </section>
  );
}
