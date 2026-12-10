"use client";

import type { Dispatch } from "react";
import type { Home } from "../../engine/types";
import { LIMITS } from "../../validation/limits";
import type { BoardAction } from "../state";
import { NumberField } from "./CoordinateField";
import { homeName } from "./labels";

interface Props {
  homes: Home[];
  dispatch: Dispatch<BoardAction>;
}

export function HomeList({ homes, dispatch }: Props) {
  const atMax = homes.length >= LIMITS.maxHomes;
  const atMin = homes.length <= LIMITS.minHomes;
  return (
    <section aria-labelledby="homes-heading" className="card">
      <h2 id="homes-heading">Homes</h2>
      <ul className="editor-list editor-cards">
        {homes.map((h) => {
          const name = homeName(homes, h.id);
          return (
            <li key={h.id} className="editor-row">
              <label className="editor-row__name">
                Name
                <input
                  type="text"
                  value={h.label ?? ""}
                  maxLength={LIMITS.maxLabel}
                  aria-label={`Label of ${name}`}
                  onChange={(e) => dispatch({ type: "editHome", id: h.id, patch: { label: e.target.value } })}
                />
              </label>
              <details className="editor-row__gps">
                <summary>Edit GPS coordinates</summary>
                <div className="editor-row__gps-fields">
                  <NumberField
                    label="Longitude"
                    value={h.lon}
                    min={-180}
                    max={180}
                    onCommit={(lon) => dispatch({ type: "editHome", id: h.id, patch: { lon } })}
                  />
                  <NumberField
                    label="Latitude"
                    value={h.lat}
                    min={-90}
                    max={90}
                    onCommit={(lat) => dispatch({ type: "editHome", id: h.id, patch: { lat } })}
                  />
                </div>
              </details>
              <button
                type="button"
                disabled={atMin}
                aria-label={`Remove ${name}`}
                onClick={() => dispatch({ type: "removeHome", id: h.id })}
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
        onClick={() => dispatch({ type: "addHome", home: { lon: 72.58, lat: 23.03 } })}
      >
        Add home
      </button>
      {atMax && <p>Limit reached: at most {LIMITS.maxHomes} homes.</p>}
    </section>
  );
}
