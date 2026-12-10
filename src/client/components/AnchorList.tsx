"use client";

import type { Dispatch } from "react";
import type { Anchor, AnchorType } from "../../engine/types";
import { LIMITS } from "../../validation/limits";
import type { BoardAction } from "../state";
import { NumberField } from "./CoordinateField";
import { HELPERS_HEADING } from "./copy";
import { ANCHOR_TYPES, anchorName, directionRuleText } from "./labels";

interface Props {
  anchors: Anchor[];
  dispatch: Dispatch<BoardAction>;
}

export function AnchorList({ anchors, dispatch }: Props) {
  const atMax = anchors.length >= LIMITS.maxAnchors;
  const atMin = anchors.length <= LIMITS.minAnchors;
  return (
    <section aria-labelledby="anchors-heading" className="card">
      <h2 id="anchors-heading">{HELPERS_HEADING}</h2>
      <ul className="editor-list editor-cards">
        {anchors.map((a) => {
          const name = anchorName(anchors, a.id);
          return (
            <li key={a.id} className="editor-row">
              <label className="editor-row__name">
                Name
                <input
                  type="text"
                  value={a.label ?? ""}
                  maxLength={LIMITS.maxLabel}
                  aria-label={`Label of ${name}`}
                  title={a.label ?? ""}
                  onChange={(e) => dispatch({ type: "editAnchor", id: a.id, patch: { label: e.target.value } })}
                />
              </label>
              <label>
                Type
                <select
                  value={a.type}
                  aria-label={`Type of ${name}`}
                  onChange={(e) => dispatch({ type: "editAnchor", id: a.id, patch: { type: e.target.value as AnchorType } })}
                >
                  {ANCHOR_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
              <NumberField
                label="Max minutes"
                value={a.allowedMinutes}
                min={LIMITS.minAllowed}
                max={LIMITS.maxAllowed}
                integer
                onCommit={(allowedMinutes) => dispatch({ type: "editAnchor", id: a.id, patch: { allowedMinutes } })}
              />
              <p className="editor-row__note">{directionRuleText(a.type)}</p>
              <details className="editor-row__gps">
                <summary>Edit GPS coordinates</summary>
                <div className="editor-row__gps-fields">
                  <NumberField
                    label="Longitude"
                    value={a.lon}
                    min={-180}
                    max={180}
                    onCommit={(lon) => dispatch({ type: "editAnchor", id: a.id, patch: { lon } })}
                  />
                  <NumberField
                    label="Latitude"
                    value={a.lat}
                    min={-90}
                    max={90}
                    onCommit={(lat) => dispatch({ type: "editAnchor", id: a.id, patch: { lat } })}
                  />
                </div>
              </details>
              <button
                type="button"
                disabled={atMin}
                aria-label={`Remove ${name}`}
                onClick={() => dispatch({ type: "removeAnchor", id: a.id })}
              >
                Remove
              </button>
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        disabled={atMax}
        onClick={() =>
          dispatch({ type: "addAnchor", anchor: { type: "Office", lon: 72.58, lat: 23.03, allowedMinutes: 20 } })
        }
      >
        Add helper
      </button>
      {atMax && <p>Limit reached: at most {LIMITS.maxAnchors} helpers. Remove one first.</p>}
    </section>
  );
}
