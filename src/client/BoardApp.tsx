"use client";

import { useCallback, useMemo, useReducer, useState } from "react";
import { classifyBoard } from "../engine/classify";
import { activeMatrix, boardReducer, initialState, isSubmittable, type BoardAction } from "./state";
import { AnchorList } from "./components/AnchorList";
import { DelaySlider } from "./components/DelaySlider";
import { FailoverToggles } from "./components/FailoverToggles";
import { HomeList } from "./components/HomeList";
import { LiveCheckButton } from "./components/LiveCheckButton";
import { ResultsTable, STATUS_TEXT } from "./components/ResultsTable";
import { SampleBanner } from "./components/SampleBanner";
import { StatusRegion } from "./components/StatusRegion";
import { anchorName, homeName } from "./components/labels";

export function BoardApp() {
  const [state, rawDispatch] = useReducer(boardReducer, undefined, initialState);
  const [liveMessage, setLiveMessage] = useState("");
  // User edits, toggles, and slider moves replace any earlier live-check message.
  const dispatch = useCallback((action: BoardAction) => {
    setLiveMessage("");
    rawDispatch(action);
  }, []);

  const results = useMemo(() => {
    const matrix = activeMatrix(state);
    if (!matrix) return null;
    return classifyBoard(state.board, matrix, state.buffer);
  }, [state]);

  const announcement = useMemo(() => {
    if (liveMessage) return liveMessage;
    if (state.notice) return state.notice;
    if (!results) return "";
    return state.board.homes
      .filter((h) => results[h.id])
      .map((h) => `${homeName(state.board.homes, h.id)}: ${STATUS_TEXT[results[h.id].status]}`)
      .join(". ");
  }, [liveMessage, state.notice, state.board, results]);

  return (
    <main>
      <h1>Care Radius</h1>
      {state.mode === "sample" && state.isSample && <SampleBanner />}
      <StatusRegion message={announcement} />
      {state.notice && <p role="note">{state.notice}</p>}
      <AnchorList anchors={state.board.anchors} dispatch={dispatch} />
      <HomeList homes={state.board.homes} dispatch={dispatch} />
      <FailoverToggles anchors={state.board.anchors} disabledIds={state.disabledIds} dispatch={dispatch} />
      <DelaySlider buffer={state.buffer} dispatch={dispatch} />
      <LiveCheckButton
        board={state.board}
        running={state.request.kind === "running"}
        submittable={isSubmittable(state)}
        dispatch={rawDispatch}
        onMessage={setLiveMessage}
      />
      {results && state.disabledIds.length > 0 && (
        <section aria-labelledby="scenario-heading">
          <h2 id="scenario-heading">Failover scenarios</h2>
          <ul>
            {state.board.homes.flatMap((h) =>
              state.disabledIds.map((id) => {
                const s = results[h.id]?.scenarios.find((sc) => sc.disabledAnchorId === id);
                if (!s) return null;
                return (
                  <li key={`${h.id}-${id}`}>
                    {homeName(state.board.homes, h.id)} without {anchorName(state.board.anchors, id)}:{" "}
                    {s.passes ? "still within limits" : "fails"}
                  </li>
                );
              }),
            )}
          </ul>
        </section>
      )}
      <ResultsTable board={state.board} results={results} />
    </main>
  );
}
