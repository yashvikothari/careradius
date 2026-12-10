import type { HomeResult } from "../../engine/classify";
import type { Board } from "../../engine/types";
import { SHORTLIST_DETAILS_SUMMARY, SHORTLIST_HEADING, STATUS_SHORT } from "./copy";
import { anchorName, homeName } from "./labels";
import { ResultsTable, STATUS_ICON, hintLines } from "./ResultsTable";

interface Props {
  board: Board;
  results: Record<string, HomeResult> | null;
}

/** "3 of 5 helpers reach on time" (traffic delay included). Never a negative minute count. */
export function reachText(r: HomeResult): string {
  const total = r.baseline.length;
  const onTime = r.baseline.filter((c) => c.pass).length;
  return total === 1 ? `${onTime} of 1 helper reaches on time` : `${onTime} of ${total} helpers reach on time`;
}

/** One plain sentence: backup ready, the helper with no backup, or what is late and how to fix it. */
export function riskNote(board: Board, r: HomeResult): string {
  const names = (ids: string[]) => ids.map((id) => anchorName(board.anchors, id)).join(", ");
  if (r.status === "Resilient") return "Backup ready: any one helper can drop out and this home is still covered.";
  if (r.status === "Fragile") {
    const which = r.fragileAnchorIds.length > 1 ? "each type" : "this type";
    return `Only 1 helper of ${which}: ${names(r.fragileAnchorIds)}. Add a backup in case they cannot come.`;
  }
  // A helper type is covered when at least one helper of that type is on time (same rule as the engine).
  const passById = new Map(r.baseline.map((c) => [c.anchorId, c.pass]));
  const uncovered = [...new Set(board.anchors.map((a) => a.type))].filter(
    (type) => !board.anchors.some((a) => a.type === type && passById.get(a.id)),
  );
  const late = board.anchors.filter((a) => uncovered.includes(a.type)).map((a) => a.id);
  const fix = r.hint ? hintLines(board, r.hint)[0] : null;
  const what = late.length ? `No helper of this kind reaches on time: ${names(late)}.` : "Over the time limit.";
  return `${what}${fix ? ` To fix: ${fix}.` : ""}`;
}

export function HomeShortlist({ board, results }: Props) {
  return (
    <section aria-labelledby="shortlist-heading" className="card shortlist">
      <h2 id="shortlist-heading">{SHORTLIST_HEADING}</h2>
      {!results ? (
        <p>No results yet. Click &quot;Check Real Drive Times&quot; to check your homes.</p>
      ) : (
        <>
          <ul className="shortlist__list" aria-label="Shortlisted homes">
            {board.homes.map((home) => {
              const r = results[home.id];
              if (!r) return null;
              const name = homeName(board.homes, home.id);
              return (
                <li key={home.id} className="shortlist__item">
                  <div className="shortlist__top">
                    <h3 className="shortlist__name">{name}</h3>
                    <span className={`status status--${r.status.toLowerCase()}`}>
                      <span aria-hidden="true">{STATUS_ICON[r.status]} </span>
                      {STATUS_SHORT[r.status]}
                    </span>
                  </div>
                  <p className="shortlist__reach">{reachText(r)}</p>
                  <p className="shortlist__note">{riskNote(board, r)}</p>
                </li>
              );
            })}
          </ul>
          <details className="shortlist__details">
            <summary>{SHORTLIST_DETAILS_SUMMARY}</summary>
            <ResultsTable board={board} results={results} />
          </details>
        </>
      )}
    </section>
  );
}
