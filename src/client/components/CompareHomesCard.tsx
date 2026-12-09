import type { HomeResult } from "../../engine/classify";
import type { Board, Status } from "../../engine/types";
import { STATUS_LABEL } from "./copy";
import { anchorName, homeName } from "./labels";

const ICON: Record<Status, string> = { Resilient: "✔", Fragile: "⚠", Outside_Limits: "✖" };

interface Props {
  board: Board;
  results: Record<string, HomeResult> | null;
}

function closestTimeLeft(r: HomeResult): string {
  const margins = r.baseline.map((c) => c.careMargin).filter((m): m is number => m !== null);
  if (margins.length === 0) return "No road route found";
  return `${Math.min(...margins)} minutes`;
}

export function CompareHomesCard({ board, results }: Props) {
  return (
    <section aria-labelledby="compare-homes-heading" className="card compare-homes">
      <h2 id="compare-homes-heading">Compare your homes</h2>
      {!results ? (
        <p>No results yet. Click &quot;Check Real Drive Times&quot; to compare your homes.</p>
      ) : (
        <ul className="compare-homes__list">
          {board.homes.map((home) => {
            const r = results[home.id];
            if (!r) return null;
            return (
              <li key={home.id} className="compare-homes__item">
                <h3>{homeName(board.homes, home.id)}</h3>
                <p>
                  <span className={`status status--${r.status.toLowerCase()}`}>
                    <span aria-hidden="true">{ICON[r.status]} </span>
                    {STATUS_LABEL[r.status]}
                  </span>
                </p>
                <p>Closest time left: {closestTimeLeft(r)}</p>
                <p>
                  Most at-risk helper:{" "}
                  {r.fragileAnchorIds.length > 0 ? anchorName(board.anchors, r.fragileAnchorIds[0]) : "None"}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
