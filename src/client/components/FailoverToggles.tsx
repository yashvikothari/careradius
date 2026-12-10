"use client";

import type { Dispatch } from "react";
import { isCritical } from "../../engine/minutes";
import type { Anchor } from "../../engine/types";
import type { BoardAction } from "../state";
import { WHAT_IF_LEGEND } from "./copy";
import { anchorName } from "./labels";

interface Props {
  anchors: Anchor[];
  disabledIds: string[];
  dispatch: Dispatch<BoardAction>;
}

/** One toggle per Caregiver or Hospital anchor. Other types get none. */
export function FailoverToggles({ anchors, disabledIds, dispatch }: Props) {
  const critical = anchors.filter((a) => isCritical(a.type));
  return (
    <fieldset className="card">
      <legend>{WHAT_IF_LEGEND}</legend>
      {critical.length === 0 && <p>No Caregiver or Hospital helpers to turn off.</p>}
      {critical.map((a) => {
        const off = disabledIds.includes(a.id);
        return (
          <label key={a.id}>
            <input
              type="checkbox"
              checked={off}
              onChange={() => dispatch({ type: "toggleDisabled", id: a.id })}
            />
            {anchorName(anchors, a.id)} unavailable{" "}
            <span className={`type-badge type-badge--${a.type.toLowerCase()}`} aria-hidden="true">
              {a.type}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
