import type { HomeResult, Hint } from "../../engine/classify";
import { MAX_ALLOWED } from "../../engine/hint";
import type { Board, Status } from "../../engine/types";
import { anchorName, homeName } from "./labels";

export const STATUS_TEXT: Record<Status, string> = {
  Resilient: "Resilient",
  Fragile: "Fragile",
  Outside_Limits: "Outside limits",
};

export const STATUS_ICON: Record<Status, string> = {
  Resilient: "✔",
  Fragile: "⚠",
  Outside_Limits: "✖",
};

export function hintLines(board: Board, hint: Hint): string[] {
  const name = (id: string) => anchorName(board.anchors, id);
  switch (hint.kind) {
    case "relax":
      return hint.increases.map((i) => `Increase ${name(i.anchorId)} limit by ${i.byMinutes} min`);
    case "critical-fails":
      return ["Cannot fix by relaxing flexible anchors"];
    case "exceeds-limit":
      return [`Needs more than ${MAX_ALLOWED} min on ${name(hint.anchorId)}`];
    case "no-route":
      return ["No route found"];
  }
}

interface Props {
  board: Board;
  results: Record<string, HomeResult> | null;
}

export function ResultsTable({ board, results }: Props) {
  if (!results) {
    return <p>No results yet. Run the live route check for this Board.</p>;
  }
  return (
    <div className="table-scroll" role="region" aria-label="Resilience results table" tabIndex={0}>
    <table>
      <caption>Resilience by home</caption>
      <thead>
        <tr>
          <th scope="col">Home</th>
          <th scope="col">Status</th>
          <th scope="col">Care margin (minutes)</th>
          <th scope="col">Fragile anchors</th>
          <th scope="col">Hint</th>
        </tr>
      </thead>
      <tbody>
        {board.homes.map((home) => {
          const r = results[home.id];
          if (!r) return null;
          return (
            <tr key={home.id}>
              <th scope="row">{homeName(board.homes, home.id)}</th>
              <td>
                <span className={`status status--${r.status.toLowerCase()}`}>
                  <span aria-hidden="true">{STATUS_ICON[r.status]} </span>
                  {STATUS_TEXT[r.status]}
                </span>
              </td>
              <td>
                <ul>
                  {r.baseline.map((c) => (
                    <li key={c.anchorId}>
                      {anchorName(board.anchors, c.anchorId)}:{" "}
                      {c.careMargin === null ? "No route found" : c.careMargin}
                    </li>
                  ))}
                </ul>
              </td>
              <td>
                {r.fragileAnchorIds.length === 0 ? (
                  "None"
                ) : (
                  <ul>
                    {r.fragileAnchorIds.map((id) => (
                      <li key={id}>{anchorName(board.anchors, id)}</li>
                    ))}
                  </ul>
                )}
              </td>
              <td>
                {r.hint ? (
                  <ul>
                    {hintLines(board, r.hint).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                ) : (
                  ""
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
    </div>
  );
}
