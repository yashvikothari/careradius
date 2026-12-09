"use client";

import { useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";

export type TabId = "whatif" | "homes" | "save";

/**
 * Pure keyboard navigation: returns the next selected index.
 * ArrowRight/ArrowLeft wrap around; Home/End jump to first/last.
 * Any other key (or an empty set) returns `current` unchanged.
 */
export function nextTab(current: number, key: string, count: number): number {
  if (count <= 0) return current;
  switch (key) {
    case "ArrowRight":
      return (current + 1) % count;
    case "ArrowLeft":
      return (current - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return current;
  }
}

export interface TabItem<Id extends string = string> {
  id: Id;
  label: string;
  content: ReactNode;
}

export interface TabsProps<Id extends string = string> {
  tabs: ReadonlyArray<TabItem<Id>>;
  /** Accessible name of the tablist. */
  label: string;
  /** Initially selected tab id; defaults to the first tab. */
  defaultTab?: Id;
  /** Called when the selected tab changes (click or keyboard). */
  onChange?: (id: Id) => void;
}

/**
 * Accessible tabs (WAI-ARIA tabs pattern, automatic activation).
 * Only the active panel's children are rendered (per design: lazy panels, so
 * e.g. the Save & Compare content and its persistence import load on open).
 * Every tabpanel element is always present (inactive ones are `hidden` and
 * empty) so each tab's aria-controls resolves to a real id.
 */
export function Tabs<Id extends string = string>({
  tabs,
  label,
  defaultTab,
  onChange,
}: TabsProps<Id>) {
  const uid = useId();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const initial = Math.max(
    0,
    tabs.findIndex((t) => t.id === defaultTab),
  );
  const [selected, setSelected] = useState(initial);
  const index = Math.min(selected, Math.max(0, tabs.length - 1));

  if (tabs.length === 0) return null;

  const tabDomId = (i: number) => `${uid}-tab-${tabs[i].id}`;
  const panelDomId = (i: number) => `${uid}-panel-${tabs[i].id}`;

  const select = (i: number) => {
    if (i === index) return;
    setSelected(i);
    onChange?.(tabs[i].id);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const target = nextTab(index, e.key, tabs.length);
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") {
      return;
    }
    e.preventDefault();
    select(target);
    refs.current[target]?.focus();
  };

  return (
    <div className="tabs">
      <div role="tablist" aria-label={label} className="tabs-list">
        {tabs.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={tabDomId(i)}
            aria-selected={i === index}
            aria-controls={panelDomId(i)}
            tabIndex={i === index ? 0 : -1}
            className="tabs-tab"
            onClick={() => select(i)}
            onKeyDown={onKeyDown}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tabs.map((t, i) => (
        <div
          key={t.id}
          role="tabpanel"
          id={panelDomId(i)}
          aria-labelledby={tabDomId(i)}
          tabIndex={0}
          hidden={i !== index}
          className="tabs-panel"
        >
          {i === index ? t.content : null}
        </div>
      ))}
    </div>
  );
}
