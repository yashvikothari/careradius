import type { HomeResult, Hint } from "../../engine/classify";
import { MAX_ALLOWED } from "../../engine/hint";
import type { Board, Status } from "../../engine/types";
import { RESULT_COLUMNS, STATUS_LABEL } from "./copy";
import { anchorName, homeName } from "./labels";

export const STATUS_TEXT: Record<Status, string> = STATUS_LABEL;

export const STATUS_ICON: Record<Status, string> = {
  Resilient: "✔",
  Fragile: "⚠",
  Outside_Limits: "✖",
};

export function hintLines(board: Board, hint: Hint): string[] {
  const name = (id: string) => anchorName(board.anchors, id);
  switch (hint.kind) {
    case "relax":
      return hint.increases.map((i) => `Allow ${i.byMinutes} more minutes for ${name(i.anchorId)}`);
    case "critical-fails":
      return ["Allowing more time for the other helpers does not fix this"];
    case "exceeds-limit":
      return [`Needs more than ${MAX_ALLOWED} minutes for ${name(hint.anchorId)}`];
    case "no-route":
      return ["No road route found"];
  }
}

interface Props {
  board: Board;
  results: Record<string, HomeResult> | null;
}

export function ResultsTable({ board, results }: Props) {
  if (!results) {
    return <p>No results yet. Click &quot;Check Real Drive Times&quot; for this Board.</p>;
  }
  return (
    <div className="table-scroll" role="region" aria-label="Results table" tabIndex={0}>
    <table>
      <caption>Results for each home</caption>
      <thead>
        <tr>
          {RESULT_COLUMNS.map((c) => (
            <th key={c} scope="col">
              {c}
            </th>
          ))}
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
                      {c.careMargin === null ? "No road route found" : c.careMargin}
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
