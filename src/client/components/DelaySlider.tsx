"use client";

import type { Dispatch } from "react";
import { DELAY_LABEL } from "./copy";
import { BUFFER_MAX, BUFFER_MIN, type BoardAction } from "../state";

interface Props {
  buffer: number;
  dispatch: Dispatch<BoardAction>;
}

export function DelaySlider({ buffer, dispatch }: Props) {
  return (
    <div className="card">
      <label htmlFor="delay-slider">{DELAY_LABEL}: {buffer} min</label>
      <input
        id="delay-slider"
        type="range"
        min={BUFFER_MIN}
        max={BUFFER_MAX}
        step={1}
        value={buffer}
        aria-valuetext={`${buffer} minutes`}
        onChange={(e) => dispatch({ type: "setBuffer", buffer: Number(e.target.value) })}
      />
    </div>
  );
}
