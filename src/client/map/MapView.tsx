"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import type { Map as MlMap, Marker as MlMarker } from "maplibre-gl";
import type { Anchor, Home } from "../../engine/types";
import { REACH_ZONE_PREFIX } from "../components/copy";
import { anchorName } from "../components/labels";
import {
  OVERLAP_LAYER_ID,
  anchorLayerIds,
  basemapStyleUrl,
  buildAttributionOptions,
  polygonsToFeature,
} from "./map-config";

/** "browse" (default) never adds a pin. The add modes place one pin, then go back to "browse". */
export type MapMode = "browse" | "home" | "helper";
export const MAP_MODE_LABELS: Record<MapMode, string> = {
  browse: "Browse / Pan map",
  home: "Tap map to add Home",
  helper: "Tap map to add Helper",
};
export type Selection = { kind: "anchor" | "home"; id: string } | null;

export interface MapViewProps {
  anchors: Anchor[];
  homes: Home[];
  /** Isoline polygons per anchor id: polygons[][ring][position] = [lon, lat]. */
  isolines?: Record<string, number[][][][]>;
  /** Helpers turned off in "What if someone cannot come?": their zone is hidden and their pin muted. */
  unavailableIds?: string[];
  /** Overlap polygon (GeoJSON Feature), or null/undefined when absent. */
  overlap?: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null;
  canAddAnchor?: boolean;
  canAddHome?: boolean;
  onAddAnchor?: (lon: number, lat: number) => void;
  onAddHome?: (lon: number, lat: number) => void;
  onMoveAnchor?: (id: string, lon: number, lat: number) => void;
  onMoveHome?: (id: string, lon: number, lat: number) => void;
  onRemoveAnchor?: (id: string) => void;
  onRemoveHome?: (id: string) => void;
  /** Increment to refit the map to every pin (for example after a place is added from search). */
  fitRequest?: number;
  /** Called with [west, south, east, north] after the map loads and after each pan or zoom. */
  onViewChange?: (viewbox: [number, number, number, number]) => void;
  /** Overrides the style URL (tests). Defaults to NEXT_PUBLIC_BASEMAP_STYLE_URL or OpenFreeMap Liberty. */
  styleUrl?: string;
}

/** maplibre-gl may load as ESM named exports or as a CommonJS default export. */
type MlCompat = typeof import("maplibre-gl") & { default: typeof import("maplibre-gl") };

/** One colour per helper, by position. The layer checkbox shows the same colour as a swatch. */
export const ZONE_COLORS = ["#d94801", "#2171b5", "#238b45", "#6a51a3", "#cb181d"];
export const OVERLAP_COLOR = "#0f172a";
export const ZONE_FILL_OPACITY = 0.08;
export const OVERLAP_FILL_OPACITY = 0.22;

/** Ahmedabad, where the sample board lives. */
export const DEFAULT_CENTER: [number, number] = [72.5714, 23.0225];
export const DEFAULT_ZOOM = 11;
export const FIT_MAX_ZOOM = 13;

/** [[west, south], [east, north]] around every pin, or null when the board is empty. */
export function boardBounds(anchors: Anchor[], homes: Home[]): [[number, number], [number, number]] | null {
  return boundsOf([...anchors, ...homes]);
}

/** [[west, south], [east, north]] around the pins, or null for an empty list. */
export function boundsOf(pts: { lon: number; lat: number }[]): [[number, number], [number, number]] | null {
  if (pts.length === 0) return null;
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const p of pts) {
    w = Math.min(w, p.lon);
    e = Math.max(e, p.lon);
    s = Math.min(s, p.lat);
    n = Math.max(n, p.lat);
  }
  return [
    [w, s],
    [e, n],
  ];
}

/** Fits the map to every pin. Skips silently when the map lacks fitBounds or it throws. */
export function fitToPins(
  map: { fitBounds?: unknown } | null | undefined,
  pins: { lon: number; lat: number }[],
): boolean {
  if (!map || typeof map.fitBounds !== "function") return false;
  const bounds = boundsOf(pins);
  if (!bounds) return false;
  try {
    (map as MlMap).fitBounds(bounds, { padding: 48, maxZoom: FIT_MAX_ZOOM, duration: 0 });
    return true;
  } catch {
    // A zero-size container (tests, hidden tab) can make fitBounds fail. The current view stays.
    return false;
  }
}

export const OVERLAP_LABEL = "Safest overlap (all helpers reach)";
export const UNAVAILABLE_SUFFIX = " (unavailable)";

/** Pin glyph per kind: Home ⌂, Caregiver C, Hospital +, Office O, Park P. */
export function markerGlyph(kind: "anchor" | "home", type?: string): string {
  if (kind === "home") return "\u2302";
  return type === "Hospital" ? "+" : type === "Office" ? "O" : type === "Park" ? "P" : "C";
}

/** Sets glyph, classes, tooltip and accessible name. Unavailable helpers are muted and say so. */
export function styleMarker(el: HTMLElement, kind: "anchor" | "home", type: string | undefined, label: string, unavailable: boolean) {
  const text = unavailable ? `${label}${UNAVAILABLE_SUFFIX}` : label;
  el.setAttribute("aria-label", `${text}. Press Delete to remove.`);
  el.title = text;
  el.textContent = markerGlyph(kind, type);
  const typeClass = kind === "anchor" ? ` map-marker--${(type ?? "caregiver").toLowerCase()}` : "";
  el.className = `map-marker map-marker--${kind}${typeClass}${unavailable ? " map-marker--unavailable" : ""}`;
  if (unavailable) el.dataset.unavailable = "true";
  else delete el.dataset.unavailable;
}

function markerElement(kind: "anchor" | "home", label: string, onSelect: () => void, onRemove: () => void) {
  const el = document.createElement("button");
  el.type = "button";
  el.dataset.kind = kind;
  styleMarker(el, kind, undefined, label, false);
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    onSelect();
  });
  el.addEventListener("keydown", (e) => {
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      onRemove();
    }
  });
  return el;
}

export function MapView(props: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const markersRef = useRef<Map<string, MlMarker>>(new Map());
  const elementsRef = useRef<Map<string, HTMLElement>>(new Map());
  const propsRef = useRef(props);
  propsRef.current = props;

  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<MapMode>("browse");
  const modeRef = useRef<MapMode>("browse");
  modeRef.current = mode;
  const [selected, setSelected] = useState<Selection>(null);
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  const [unavailable, setUnavailable] = useState(false);

  // Create the map once. MapLibre is loaded in the browser only.
  useEffect(() => {
    let cancelled = false;
    let map: MlMap | null = null;
    (async () => {
      const ml = await import("maplibre-gl");
      if (cancelled || !containerRef.current) return;
      const Ctor = ml.Map ?? (ml as MlCompat).default.Map;
      const Attr = ml.AttributionControl ?? (ml as MlCompat).default.AttributionControl;
      try {
        const setWorkerUrl = ml.setWorkerUrl ?? (ml as MlCompat).default?.setWorkerUrl;
        setWorkerUrl?.("/maplibre/maplibre-gl-worker.mjs");
      } catch {
        // Test mocks of maplibre-gl may omit setWorkerUrl.
      }
      try {
        map = new Ctor({
          container: containerRef.current,
          style: propsRef.current.styleUrl ?? basemapStyleUrl(),
          center: DEFAULT_CENTER,
          zoom: DEFAULT_ZOOM,
          attributionControl: false,
        });
      } catch {
        // No WebGL2 (old browser, jsdom). Everything outside the map keeps working.
        if (!cancelled) setUnavailable(true);
        return;
      }
      // Always expanded (compact: false). Never removed, hidden, or collapsed.
      map.addControl(new Attr(buildAttributionOptions()), "bottom-right");
      map.on("click", (e: { lngLat: { lng: number; lat: number } }) => {
        const p = propsRef.current;
        const { lng, lat } = e.lngLat;
        setSelected(null);
        const current = modeRef.current;
        // Browse mode: clicks, drags and zooms only move the map.
        if (current === "browse") return;
        if (current === "helper") {
          if (p.canAddAnchor !== false) p.onAddAnchor?.(lng, lat);
        } else if (p.canAddHome !== false) p.onAddHome?.(lng, lat);
        // One pin per choice, so the next pan or click never drops an accidental pin.
        modeRef.current = "browse";
        setMode("browse");
      });
      const reportView = () => {
        const m = map as unknown as { getBounds?: () => { getWest(): number; getSouth(): number; getEast(): number; getNorth(): number } };
        if (typeof m.getBounds !== "function") return;
        try {
          const b = m.getBounds();
          propsRef.current.onViewChange?.([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
        } catch {
          // Bounds are not ready yet (zero-size container). Search falls back to the Board area.
        }
      };
      map.on("moveend", reportView);
      map.on("load", reportView);
      mapRef.current = map;
      if (map.loaded?.()) setReady(true);
      else map.on("load", () => !cancelled && setReady(true));
    })();
    return () => {
      cancelled = true;
      for (const m of markersRef.current.values()) m.remove();
      markersRef.current.clear();
      map?.remove();
      mapRef.current = null;
      setReady(false);
    };
  }, []);

  // Fit the view to every pin once, when the map first loads.
  const fittedRef = useRef(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || fittedRef.current) return;
    if (props.anchors.length + props.homes.length === 0) return;
    fittedRef.current = true;
    fitToPins(map, [...props.anchors, ...props.homes]);
  }, [ready, props.anchors, props.homes]);

  // Refit when a place is added from search (fitRequest increments).
  const fitRequest = props.fitRequest ?? 0;
  const lastFitRequestRef = useRef(0);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || fitRequest === lastFitRequestRef.current) return;
    lastFitRequestRef.current = fitRequest;
    const p = propsRef.current;
    fitToPins(map, [...p.anchors, ...p.homes]);
  }, [ready, fitRequest]);

  // Sync markers (anchors and homes).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    let cancelled = false;
    (async () => {
      const ml = await import("maplibre-gl");
      if (cancelled) return;
      const MarkerCtor = ml.Marker ?? (ml as MlCompat).default.Marker;
      const off = new Set(props.unavailableIds ?? []);
      const wanted = new Map<
        string,
        { kind: "anchor" | "home"; lon: number; lat: number; label: string; type?: string; unavailable: boolean }
      >();
      props.anchors.forEach((a, i) =>
        wanted.set(`anchor:${a.id}`, {
          kind: "anchor",
          lon: a.lon,
          lat: a.lat,
          label: `Helper ${i + 1}, ${a.label ?? a.type} (${a.type})`,
          type: a.type,
          unavailable: off.has(a.id),
        }),
      );
      props.homes.forEach((h, i) =>
        wanted.set(`home:${h.id}`, {
          kind: "home",
          lon: h.lon,
          lat: h.lat,
          label: `Home ${i + 1}, ${h.label ?? "home"}`,
          unavailable: false,
        }),
      );
      for (const [key, marker] of markersRef.current) {
        if (!wanted.has(key)) {
          marker.remove();
          markersRef.current.delete(key);
          elementsRef.current.delete(key);
        }
      }
      for (const [key, w] of wanted) {
        const id = key.slice(key.indexOf(":") + 1);
        const existing = markersRef.current.get(key);
        if (existing) {
          existing.setLngLat([w.lon, w.lat]);
          const el = elementsRef.current.get(key);
          if (el) styleMarker(el, w.kind, w.type, w.label, w.unavailable);
          continue;
        }
        const el = markerElement(
          w.kind,
          w.label,
          () => setSelected({ kind: w.kind, id }),
          () => (w.kind === "anchor" ? propsRef.current.onRemoveAnchor?.(id) : propsRef.current.onRemoveHome?.(id)),
        );
        styleMarker(el, w.kind, w.type, w.label, w.unavailable);
        elementsRef.current.set(key, el);
        const marker = new MarkerCtor({ element: el, draggable: true }).setLngLat([w.lon, w.lat]).addTo(map);
        marker.on("dragend", () => {
          const { lng, lat } = marker.getLngLat();
          if (w.kind === "anchor") propsRef.current.onMoveAnchor?.(id, lng, lat);
          else propsRef.current.onMoveHome?.(id, lng, lat);
        });
        markersRef.current.set(key, marker);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ready, props.anchors, props.homes, props.unavailableIds]);

  // Sync isoline layers (one per anchor) and the overlap layer.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const keep = new Set<string>();
    const offSources = new Set((props.unavailableIds ?? []).map((id) => anchorLayerIds(id).source));
    const upsert = (sourceId: string, fillId: string, lineId: string, data: GeoJSON.Feature, color: string, fillOpacity: number) => {
      keep.add(sourceId);
      const src = map.getSource(sourceId) as { setData: (d: GeoJSON.Feature) => void } | undefined;
      if (src) src.setData(data);
      else {
        map.addSource(sourceId, { type: "geojson", data });
        map.addLayer({ id: fillId, type: "fill", source: sourceId, paint: { "fill-color": color, "fill-opacity": fillOpacity } });
        map.addLayer({ id: lineId, type: "line", source: sourceId, paint: { "line-color": color, "line-width": 1.5, "line-opacity": 0.9 } });
      }
      const vis = hidden[sourceId] || offSources.has(sourceId) ? "none" : "visible";
      map.setLayoutProperty(fillId, "visibility", vis);
      map.setLayoutProperty(lineId, "visibility", vis);
    };
    props.anchors.forEach((a, i) => {
      const polys = props.isolines?.[a.id];
      if (!polys || polys.length === 0) return;
      const ids = anchorLayerIds(a.id);
      upsert(ids.source, ids.fill, ids.line, polygonsToFeature(polys), ZONE_COLORS[i % ZONE_COLORS.length], ZONE_FILL_OPACITY);
    });
    if (props.overlap) {
      upsert(OVERLAP_LAYER_ID, `${OVERLAP_LAYER_ID}-fill`, `${OVERLAP_LAYER_ID}-line`, props.overlap, OVERLAP_COLOR, OVERLAP_FILL_OPACITY);
    }
    // Remove stale layers and sources.
    const style = map.getStyle();
    const stale = (style?.sources ? Object.keys(style.sources) : []).filter(
      (s) => (s === OVERLAP_LAYER_ID || s.startsWith("isoline-")) && !keep.has(s),
    );
    for (const s of stale) {
      for (const suffix of ["-fill", "-line"]) if (map.getLayer(`${s}${suffix}`)) map.removeLayer(`${s}${suffix}`);
      map.removeSource(s);
    }
  }, [ready, props.anchors, props.isolines, props.overlap, hidden, props.unavailableIds]);

  const offIds = new Set(props.unavailableIds ?? []);
  const layerControls: { id: string; label: string; color: string; unavailable: boolean }[] = [];
  props.anchors.forEach((a, i) => {
    if (props.isolines?.[a.id]?.length) {
      const unavailable = offIds.has(a.id);
      layerControls.push({
        id: anchorLayerIds(a.id).source,
        label: `${REACH_ZONE_PREFIX} ${anchorName(props.anchors, a.id)}${unavailable ? UNAVAILABLE_SUFFIX : ""}`,
        color: ZONE_COLORS[i % ZONE_COLORS.length],
        unavailable,
      });
    }
  });
  if (props.overlap) layerControls.push({ id: OVERLAP_LAYER_ID, label: OVERLAP_LABEL, color: OVERLAP_COLOR, unavailable: false });
  const anyHidden = layerControls.some((c) => hidden[c.id]);

  return (
    <div className="map-view">
      <div className="map-view__toolbar" role="group" aria-label="Map tools">
        <label>
          Map mode:{" "}
          <select value={mode} onChange={(e) => setMode(e.target.value as MapMode)}>
            <option value="browse">{MAP_MODE_LABELS.browse}</option>
            <option value="home" disabled={props.canAddHome === false}>
              {MAP_MODE_LABELS.home}
            </option>
            <option value="helper" disabled={props.canAddAnchor === false}>
              {MAP_MODE_LABELS.helper}
            </option>
          </select>
        </label>
        {mode !== "browse" && (
          <p className="map-view__mode-hint">
            Tap the map once to place the {mode === "home" ? "home" : "helper"}.
          </p>
        )}
        <button
          type="button"
          disabled={!selected}
          onClick={() => {
            if (!selected) return;
            if (selected.kind === "anchor") props.onRemoveAnchor?.(selected.id);
            else props.onRemoveHome?.(selected.id);
            setSelected(null);
          }}
        >
          Remove selected
        </button>
      </div>
      <ul className="map-view__legend" aria-label="Map legend">
        <li>
          <span className="map-view__key map-view__key--home" aria-hidden="true">
            {markerGlyph("home")}
          </span>
          Home
        </li>
        {(["Caregiver", "Hospital", "Office"] as const).map((t) => (
          <li key={t}>
            <span className={`map-view__key map-view__key--${t.toLowerCase()}`} aria-hidden="true">
              {markerGlyph("anchor", t)}
            </span>
            {t}
          </li>
        ))}
      </ul>
      {layerControls.length > 0 && (
        <fieldset className="map-view__layers">
          <legend>Map layers</legend>
          <button
            type="button"
            className="map-view__toggle-all"
            onClick={() =>
              setHidden(anyHidden ? {} : Object.fromEntries(layerControls.map((c) => [c.id, true])))
            }
          >
            {anyHidden ? "Show all zones" : "Hide all zones"}
          </button>
          {layerControls.map((c) => (
            <label key={c.id} className={c.unavailable ? "map-view__layer--unavailable" : undefined}>
              <input
                type="checkbox"
                checked={!hidden[c.id] && !c.unavailable}
                disabled={c.unavailable}
                onChange={(e) => setHidden((h) => ({ ...h, [c.id]: !e.target.checked }))}
              />
              <span
                className="map-view__zone-swatch"
                style={{ backgroundColor: c.color, borderColor: c.color, opacity: hidden[c.id] || c.unavailable ? 0.35 : 1 }}
                aria-hidden="true"
              />{" "}
              {c.label}
            </label>
          ))}
        </fieldset>
      )}
      {unavailable && (
        <p className="map-view__unavailable">
          The map cannot be shown in this browser because WebGL2 is not available. Results and editing still work.
        </p>
      )}
      <div ref={containerRef} className="map-view__map" style={{ width: "100%", minWidth: 0 }} data-testid="map-container" />
    </div>
  );
}

export default MapView;
