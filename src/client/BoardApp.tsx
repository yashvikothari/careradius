"use client";

import { useCallback, useEffect, useMemo, useReducer, useState } from "react";
import { classifyBoard } from "../engine/classify";
import { activeMatrix, boardReducer, initialState, isSubmittable, type BoardAction } from "./state";
import { CompareHomesCard } from "./components/CompareHomesCard";
import { AnchorList } from "./components/AnchorList";
import { DelaySlider } from "./components/DelaySlider";
import { FailoverToggles } from "./components/FailoverToggles";
import { HomeList } from "./components/HomeList";
import { LiveCheckButton } from "./components/LiveCheckButton";
import { ResultsTable, STATUS_ICON, STATUS_TEXT } from "./components/ResultsTable";
import { PlaceSearch } from "./components/PlaceSearch";
import { SavedBoards } from "./components/SavedBoards";
import { SampleBanner } from "./components/SampleBanner";
import { StatusRegion } from "./components/StatusRegion";
import { StepStrip } from "./components/StepStrip";
import { LEGEND_HEADING, STATUS_LABEL, STATUS_MEANING, WHAT_IF_SCENARIOS_HEADING } from "./components/copy";
import { Tabs, type TabId } from "./components/Tabs";
import { anchorName, homeName } from "./components/labels";
import { MapView } from "./map/MapView";
import { LIMITS } from "../validation/limits";
import type { Status } from "../engine/types";

const SUMMARY_ORDER: Status[] = ["Resilient", "Fragile", "Outside_Limits"];

type OverlapFeature = GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
/** null = no live data (no overlap shown). feature null = empty intersection. */
type OverlapResult = { feature: OverlapFeature | null } | null;

export function BoardApp() {
  const [state, rawDispatch] = useReducer(boardReducer, undefined, initialState);
  const [liveMessage, setLiveMessage] = useState("");
  // User edits, toggles, and slider moves replace any earlier live-check message.
  const [changeNote, setChangeNote] = useState("");
  const dispatch = useCallback((action: BoardAction) => {
    setLiveMessage("");
    setChangeNote("");
    rawDispatch(action);
  }, []);
  // Toggles and slider announce what changed plus the resulting statuses.
  const dispatchControl = useCallback(
    (action: BoardAction) => {
      dispatch(action);
      if (action.type === "setBuffer") {
        setChangeNote(`Extra traffic delay set to ${action.buffer} minutes.`);
      } else if (action.type === "toggleDisabled") {
        setChangeNote(`Toggled ${anchorName(state.board.anchors, action.id)}.`);
      }
    },
    [dispatch, state.board.anchors],
  );

  const [fitRequest, setFitRequest] = useState(0);
  const requestFit = useCallback(() => setFitRequest((n) => n + 1), []);

  const results = useMemo(() => {
    const matrix = activeMatrix(state);
    if (!matrix) return null;
    return classifyBoard(state.board, matrix, state.buffer);
  }, [state]);

  // Isolines held in memory, keyed by anchor id. Present only for live data.
  const isolines = useMemo(() => {
    if (state.mode !== "live" || !state.liveData) return undefined;
    const out: Record<string, number[][][][]> = {};
    for (const iso of state.liveData.isolines) {
      const anchor = state.board.anchors[iso.anchorIndex];
      if (anchor) out[anchor.id] = iso.polygons;
    }
    return out;
  }, [state.mode, state.liveData, state.board.anchors]);

  // Overlap is recomputed on the client from in-memory isolines (no API call).
  // The Spatial_Engine (Turf) is loaded on demand so it stays out of the guest bundle.
  const [overlapResult, setOverlapResult] = useState<OverlapResult>(null);
  useEffect(() => {
    if (!isolines) {
      setOverlapResult(null);
      return;
    }
    let cancelled = false;
    const enabled = state.board.anchors.map((a) => a.id).filter((id) => !state.disabledIds.includes(id));
    import("../spatial/overlap")
      .then(({ overlapPolygon }) => {
        if (cancelled) return;
        const feature = overlapPolygon(new Map(Object.entries(isolines)), enabled) as OverlapFeature | null;
        setOverlapResult({ feature });
      })
      .catch(() => {
        if (!cancelled) setOverlapResult({ feature: null });
      });
    return () => {
      cancelled = true;
    };
  }, [isolines, state.board.anchors, state.disabledIds]);

  const announcement = useMemo(() => {
    if (liveMessage) return liveMessage;
    if (state.notice) return state.notice;
    if (!results) return "";
    const summary = state.board.homes
      .filter((h) => results[h.id])
      .map((h) => `${homeName(state.board.homes, h.id)}: ${STATUS_TEXT[results[h.id].status]}`)
      .join(". ");
    return changeNote ? `${changeNote} ${summary}` : summary;
  }, [liveMessage, state.notice, state.board, results, changeNote]);

  const counts = useMemo(() => {
    const c: Record<Status, number> = { Resilient: 0, Fragile: 0, Outside_Limits: 0 };
    if (!results) return null;
    for (const h of state.board.homes) {
      const r = results[h.id];
      if (r) c[r.status] += 1;
    }
    return c;
  }, [results, state.board.homes]);

  const live = state.mode === "live";

  return (
    <main>
      <header className="app-header">
        <div>
          <h1>Care Radius</h1>
          <p className="app-subtitle">
            Checks whether each home can still reach help when a caregiver cannot come or traffic adds delay.
          </p>
        </div>
        <p className={`mode-pill mode-pill--${live ? "live" : "sample"}`} data-testid="mode-pill">
          {live ? "Live Mode (Amazon Location Geo-Routes)" : "Sample Mode (0 AWS calls)"}
        </p>
      </header>
      <StepStrip />
      {state.mode === "sample" && state.isSample && <SampleBanner />}
      <StatusRegion message={announcement} />
      {state.notice && <p role="note">{state.notice}</p>}
      {counts && (
        <ul className="summary" aria-label="Status summary">
          {SUMMARY_ORDER.map((s) => (
            <li key={s} className={`summary__item summary__item--${s.toLowerCase()}`}>
              <span>
                <span aria-hidden="true">{STATUS_ICON[s]} </span>
                {STATUS_TEXT[s]}
              </span>
              <span className="summary__count">{counts[s]}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="workspace">
        <div className="workspace__primary">
          <LiveCheckButton
            board={state.board}
            running={state.request.kind === "running"}
            submittable={isSubmittable(state)}
            dispatch={rawDispatch}
            onMessage={setLiveMessage}
          />
          <PlaceSearch board={state.board} dispatch={dispatch} onPlaceAdded={requestFit} idPrefix="place-search-map" />
          <MapView
            fitRequest={fitRequest}
            anchors={state.board.anchors}
            homes={state.board.homes}
            isolines={isolines}
            overlap={overlapResult?.feature ?? null}
            canAddAnchor={state.board.anchors.length < LIMITS.maxAnchors}
            canAddHome={state.board.homes.length < LIMITS.maxHomes}
            onAddAnchor={(lon, lat) => dispatch({ type: "addAnchor", anchor: { type: "Office", lon, lat, allowedMinutes: 30 } })}
            onAddHome={(lon, lat) => dispatch({ type: "addHome", home: { lon, lat } })}
            onMoveAnchor={(id, lon, lat) => dispatch({ type: "moveAnchor", id, lon, lat })}
            onMoveHome={(id, lon, lat) => dispatch({ type: "moveHome", id, lon, lat })}
            onRemoveAnchor={(id) => dispatch({ type: "removeAnchor", id })}
            onRemoveHome={(id) => dispatch({ type: "removeHome", id })}
          />
          <CompareHomesCard board={state.board} results={results} />
          {overlapResult && overlapResult.feature === null && <p data-testid="no-overlap">No overlap</p>}
          <ResultsTable board={state.board} results={results} />
          {results && state.disabledIds.length > 0 && (
            <section aria-labelledby="scenario-heading" className="card">
              <h2 id="scenario-heading">{WHAT_IF_SCENARIOS_HEADING}</h2>
              <ul>
                {state.board.homes.flatMap((h) =>
                  state.disabledIds.map((id) => {
                    const s = results[h.id]?.scenarios.find((sc) => sc.disabledAnchorId === id);
                    if (!s) return null;
                    return (
                      <li key={`${h.id}-${id}`}>
                        {homeName(state.board.homes, h.id)} without {anchorName(state.board.anchors, id)}:{" "}
                        {s.passes ? "still within the time limit" : "is over the time limit"}
                      </li>
                    );
                  }),
                )}
              </ul>
            </section>
          )}
        </div>
        <div className="workspace__secondary">
          <Tabs<TabId>
            label="Board tools"
            defaultTab="whatif"
            tabs={[
              {
                id: "whatif",
                label: "Test What-If",
                content: (
                  <>
                    <FailoverToggles anchors={state.board.anchors} disabledIds={state.disabledIds} dispatch={dispatchControl} />
                    <DelaySlider buffer={state.buffer} dispatch={dispatchControl} />
                    <section aria-labelledby="legend-heading" className="card">
                      <h2 id="legend-heading">{LEGEND_HEADING}</h2>
                      <ul className="status-legend">
                        {SUMMARY_ORDER.map((s) => (
                          <li key={s}>
                            <span className={`status status--${s.toLowerCase()}`}>
                              <span aria-hidden="true">{STATUS_ICON[s]} </span>
                              {STATUS_LABEL[s]}
                            </span>{" "}
                            {STATUS_MEANING[s]}
                          </li>
                        ))}
                      </ul>
                    </section>
                  </>
                ),
              },
              {
                id: "homes",
                label: "Homes & Helpers",
                content: (
                  <>
                    <PlaceSearch board={state.board} dispatch={dispatch} onPlaceAdded={requestFit} idPrefix="place-search-tab" />
                    <AnchorList anchors={state.board.anchors} dispatch={dispatch} />
                    <HomeList homes={state.board.homes} dispatch={dispatch} />
                  </>
                ),
              },
              {
                id: "save",
                label: "Save & Compare",
                content: (
                  <SavedBoards
                    board={state.board}
                    onLoadBoard={(board) => dispatch({ type: "replaceBoard", board })}
                    onMessage={setLiveMessage}
                    minutes={activeMatrix(state)}
                    buffer={state.buffer}
                    basis={live ? "live" : "sample"}
                  />
                ),
              },
            ]}
          />
        </div>
      </div>
    </main>
  );
}
