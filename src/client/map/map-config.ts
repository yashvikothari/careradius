export const DEFAULT_BASEMAP_STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";

export const ATTRIBUTION_HTML =
  '<a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> © ' +
  '<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener noreferrer">OpenMapTiles</a> Data from ' +
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>';

export const OVERLAP_LAYER_ID = "overlap";

/** Basemap style URL. The env var is read literally so Next.js can inline it. */
export function basemapStyleUrl(): string {
  const v = process.env.NEXT_PUBLIC_BASEMAP_STYLE_URL;
  return v && v.trim() !== "" ? v.trim() : DEFAULT_BASEMAP_STYLE_URL;
}

/** Options for MapLibre's AttributionControl: always expanded, never compact. */
export function buildAttributionOptions(): { compact: false; customAttribution: string } {
  return { compact: false, customAttribution: ATTRIBUTION_HTML };
}

export function anchorLayerIds(anchorId: string) {
  const source = `isoline-${anchorId}`;
  return { source, fill: `${source}-fill`, line: `${source}-line` };
}

export function polygonsToFeature(polygons: number[][][][]): GeoJSON.Feature<GeoJSON.MultiPolygon> {
  return { type: "Feature", properties: {}, geometry: { type: "MultiPolygon", coordinates: polygons } };
}
