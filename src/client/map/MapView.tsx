"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import type { Map as MlMap, Marker as MlMarker } from "maplibre-gl";
import type { Anchor, Home } from "../../engine/types";
import {
  OVERLAP_LAYER_ID,
  anchorLayerIds,
  basemapStyleUrl,
  buildAttributionOptions,
  polygonsToFeature,
} from "./map-config";

export type AddMode = "anchor" | "home";
export type Selection = { kind: "anchor" | "home"; id: string } | null;

export interface MapViewProps {
  anchors: Anchor[];
  homes: Home[];
  /** Isoline polygons per anchor id: polygons[][ring][position] = [lon, lat]. */
  isolines?: Record<string, number[][][][]>;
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
  /** Overrides the style URL (tests). Defaults to NEXT_PUBLIC_BASEMAP_STYLE_URL or OpenFreeMap Liberty. */
  styleUrl?: string;
}

/** maplibre-gl may load as ESM named exports or as a CommonJS default export. */
type MlCompat = typeof import("maplibre-gl") & { default: typeof import("maplibre-gl") };

const COLORS = ["#d94801", "#2171b5", "#238b45", "#6a51a3", "#cb181d"];

function markerElement(kind: "anchor" | "home", label: string, onSelect: () => void, onRemove: () => void) {
  const el = document.createElement("button");
  el.type = "button";
  el.setAttribute("aria-label", `${label}. Press Delete to remove.`);
  el.dataset.kind = kind;
  el.textContent = kind === "anchor" ? "A" : "H";
  el.style.cssText =
    "width:28px;height:28px;border-radius:" +
    (kind === "anchor" ? "4px" : "50%") +
    ";border:2px solid #fff;background:#1f2937;color:#fff;font:600 12px sans-serif;cursor:grab;";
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
  const propsRef = useRef(props);
  propsRef.current = props;

  const [ready, setReady] = useState(false);
  const [addMode, setAddMode] = useState<AddMode>("anchor");
  const addModeRef = useRef<AddMode>("anchor");
  addModeRef.current = addMode;
  const [selected, setSelected] = useState<Selection>(null);
  const [hidden, setHidden] = useState<Record<string, boolean>>({});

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
      map = new Ctor({
        container: containerRef.current,
        style: propsRef.current.styleUrl ?? basemapStyleUrl(),
        center: [77.59, 12.97],
        zoom: 10,
        attributionControl: false,
      });
      // Always expanded (compact: false). Never removed, hidden, or collapsed.
      map.addControl(new Attr(buildAttributionOptions()), "bottom-right");
      map.on("click", (e: { lngLat: { lng: number; lat: number } }) => {
        const p = propsRef.current;
        const { lng, lat } = e.lngLat;
        setSelected(null);
        if (addModeRef.current === "anchor") {
          if (p.canAddAnchor !== false) p.onAddAnchor?.(lng, lat);
        } else if (p.canAddHome !== false) p.onAddHome?.(lng, lat);
      });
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

  // Sync markers (anchors and homes).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    let cancelled = false;
    (async () => {
      const ml = await import("maplibre-gl");
      if (cancelled) return;
      const MarkerCtor = ml.Marker ?? (ml as MlCompat).default.Marker;
      const wanted = new Map<string, { kind: "anchor" | "home"; lon: number; lat: number; label: string }>();
      props.anchors.forEach((a, i) =>
        wanted.set(`anchor:${a.id}`, {
          kind: "anchor",
          lon: a.lon,
          lat: a.lat,
          label: `Anchor ${i + 1}, ${a.label ?? a.type}`,
        }),
      );
      props.homes.forEach((h, i) =>
        wanted.set(`home:${h.id}`, { kind: "home", lon: h.lon, lat: h.lat, label: `Home ${i + 1}, ${h.label ?? "home"}` }),
      );
      for (const [key, marker] of markersRef.current) {
        if (!wanted.has(key)) {
          marker.remove();
          markersRef.current.delete(key);
        }
      }
      for (const [key, w] of wanted) {
        const id = key.slice(key.indexOf(":") + 1);
        const existing = markersRef.current.get(key);
        if (existing) {
          existing.setLngLat([w.lon, w.lat]);
          continue;
        }
        const el = markerElement(
          w.kind,
          w.label,
          () => setSelected({ kind: w.kind, id }),
          () => (w.kind === "anchor" ? propsRef.current.onRemoveAnchor?.(id) : propsRef.current.onRemoveHome?.(id)),
        );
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
  }, [ready, props.anchors, props.homes]);

  // Sync isoline layers (one per anchor) and the overlap layer.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const keep = new Set<string>();
    const upsert = (sourceId: string, fillId: string, lineId: string, data: GeoJSON.Feature, color: string, fillOpacity: number) => {
      keep.add(sourceId);
      const src = map.getSource(sourceId) as { setData: (d: GeoJSON.Feature) => void } | undefined;
      if (src) src.setData(data);
      else {
        map.addSource(sourceId, { type: "geojson", data });
        map.addLayer({ id: fillId, type: "fill", source: sourceId, paint: { "fill-color": color, "fill-opacity": fillOpacity } });
        map.addLayer({ id: lineId, type: "line", source: sourceId, paint: { "line-color": color, "line-width": 2 } });
      }
      const vis = hidden[sourceId] ? "none" : "visible";
      map.setLayoutProperty(fillId, "visibility", vis);
      map.setLayoutProperty(lineId, "visibility", vis);
    };
    props.anchors.forEach((a, i) => {
      const polys = props.isolines?.[a.id];
      if (!polys || polys.length === 0) return;
      const ids = anchorLayerIds(a.id);
      upsert(ids.source, ids.fill, ids.line, polygonsToFeature(polys), COLORS[i % COLORS.length], 0.12);
    });
    if (props.overlap) {
      upsert(OVERLAP_LAYER_ID, `${OVERLAP_LAYER_ID}-fill`, `${OVERLAP_LAYER_ID}-line`, props.overlap, "#000000", 0.35);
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
  }, [ready, props.anchors, props.isolines, props.overlap, hidden]);

  const layerControls: { id: string; label: string }[] = [];
  props.anchors.forEach((a, i) => {
    if (props.isolines?.[a.id]?.length) {
      layerControls.push({ id: anchorLayerIds(a.id).source, label: `Isoline: ${a.label ?? a.type} ${i + 1}` });
    }
  });
  if (props.overlap) layerControls.push({ id: OVERLAP_LAYER_ID, label: "Overlap" });

  return (
    <div className="map-view">
      <div className="map-view__toolbar" role="group" aria-label="Map tools">
        <label>
          Click map to add:{" "}
          <select value={addMode} onChange={(e) => setAddMode(e.target.value as AddMode)}>
            <option value="anchor" disabled={props.canAddAnchor === false}>
              Anchor
            </option>
            <option value="home" disabled={props.canAddHome === false}>
              Home
            </option>
          </select>
        </label>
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
      {layerControls.length > 0 && (
        <fieldset className="map-view__layers">
          <legend>Map layers</legend>
          {layerControls.map((c) => (
            <label key={c.id}>
              <input
                type="checkbox"
                checked={!hidden[c.id]}
                onChange={(e) => setHidden((h) => ({ ...h, [c.id]: !e.target.checked }))}
              />{" "}
              {c.label}
            </label>
          ))}
        </fieldset>
      )}
      <div ref={containerRef} className="map-view__map" style={{ width: "100%", minWidth: 0, height: 420 }} data-testid="map-container" />
    </div>
  );
}

export default MapView;
