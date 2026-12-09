import { useMemo } from "react";
import type { Board, MinutesMatrix, Status } from "../../engine/types";
import { minutesForSavedBoard, summarizeBoard, type BoardSummaryView, type MinutesBasis } from "../compare";
import { STATUS_LABEL } from "./copy";

const ICON: Record<Status, string> = { Resilient: "✔", Fragile: "⚠", Outside_Limits: "✖" };

export const NO_TRAVEL_TIMES_MESSAGE = "No travel times were available, so only the structure is compared.";

export function basisLabel(basis: MinutesBasis): string {
  if (basis === "sample") return "Based on sample travel times";
  if (basis === "live") return "Based on live road drive times";
  return NO_TRAVEL_TIMES_MESSAGE;
}

interface Props {
  current: { board: Board; minutes: MinutesMatrix | null; basis: "sample" | "live" };
  buffer: number;
  saved: { name: string; board: Board };
  onSwitch: () => void;
  onClose: () => void;
}

function Side({ id, title, summary }: { id: string; title: string; summary: BoardSummaryView }) {
  const rows: [Status, number | null][] = [
    ["Resilient", summary.counts?.safe ?? null],
    ["Fragile", summary.counts?.atRisk ?? null],
    ["Outside_Limits", summary.counts?.tooFar ?? null],
  ];
  return (
    <section aria-labelledby={id} className="compare-card__side">
      <h3 id={id}>{title}</h3>
      <p className="compare-card__basis">{basisLabel(summary.basis)}</p>
      {summary.counts && (
        <ul aria-label={`${title} status counts`} className="compare-card__counts">
          {rows.map(([s, n]) => (
            <li key={s}>
              <span aria-hidden="true">{ICON[s]} </span>
              {STATUS_LABEL[s]}: {n}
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
    </section>
  );
}

export function CompareCard({ current, buffer, saved, onSwitch, onClose }: Props) {
  const currentSummary = useMemo(
    () => summarizeBoard(current.board, current.minutes, buffer, current.basis),
    [current.board, current.minutes, current.basis, buffer],
  );
  const savedSummary = useMemo(
    () => summarizeBoard(saved.board, minutesForSavedBoard(saved.board), buffer, "sample"),
    [saved.board, buffer],
  );
  return (
    <section aria-labelledby="compare-heading" className="card compare-card">
      <h2 id="compare-heading">Compare boards</h2>
      <div className="compare-card__grid">
        <Side id="compare-current" title="Current Board" summary={currentSummary} />
        <Side id="compare-saved" title={`Saved Board ("${saved.name}")`} summary={savedSummary} />
      </div>
      <div className="compare-card__actions">
        <button type="button" onClick={onSwitch}>
          Switch to this board
        </button>{" "}
        <button type="button" onClick={onClose}>
          Close compare
        </button>
      </div>
    </section>
  );
}
