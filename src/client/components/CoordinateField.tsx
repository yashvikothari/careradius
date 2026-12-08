"use client";

import { useState } from "react";

interface Props {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  integer?: boolean;
  onCommit: (value: number) => void;
}

/** Number entry that keeps a text draft and commits only valid in-range values. */
export function NumberField({ label, value, min, max, step, integer, onCommit }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? String(value);
  const parsed = text.trim() === "" ? NaN : Number(text);
  const valid = Number.isFinite(parsed) && parsed >= min && parsed <= max && (!integer || Number.isInteger(parsed));
  return (
    <label>
      {label}
      <input
        type="number"
        inputMode="decimal"
        value={text}
        min={min}
        max={max}
        step={step ?? (integer ? 1 : "any")}
        aria-invalid={!valid}
        onChange={(e) => {
          const next = e.target.value;
          setDraft(next);
          const n = next.trim() === "" ? NaN : Number(next);
          if (Number.isFinite(n) && n >= min && n <= max && (!integer || Number.isInteger(n))) onCommit(n);
        }}
        onBlur={() => setDraft(null)}
      />
    </label>
  );
}
