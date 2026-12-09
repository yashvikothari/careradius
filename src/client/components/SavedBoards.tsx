"use client";

import { Suspense, lazy, useState, type ComponentType } from "react";
import type { Board, MinutesMatrix } from "../../engine/types";

interface PanelProps {
  board: Board;
  onLoadBoard: (board: Board) => void;
  onMessage: (message: string) => void;
  minutes?: MinutesMatrix | null;
  buffer?: number;
  basis?: "sample" | "live";
}

// Created on first click only, so the persistence chunk is never requested at page load.
let panelLoader: React.LazyExoticComponent<ComponentType<PanelProps>> | null = null;
function getPanel() {
  panelLoader ??= lazy(() => import("./SavedBoardsPanel"));
  return panelLoader;
}

/**
 * Optional sign-in entry. Guest features never depend on it. Nothing from
 * src/persistence loads, and no Auth or database request is made, until the
 * user opens the panel.
 */
export function SavedBoards(props: PanelProps) {
  const [open, setOpen] = useState(false);
  const Panel = open ? getPanel() : null;

  return (
    <section aria-labelledby="saved-heading" className="card card--subtle">
      <h2 id="saved-heading">Saved boards</h2>
      <p>Optional. You can use everything else without signing in.</p>
      <button type="button" aria-expanded={open} aria-controls="saved-panel" onClick={() => setOpen((o) => !o)}>
        {open ? "Close saved boards" : "Sign in to save boards"}
      </button>
      <div id="saved-panel" hidden={!open}>
        {Panel && (
          <Suspense fallback={<p>Loading...</p>}>
            <Panel {...props} />
          </Suspense>
        )}
      </div>
    </section>
  );
}
