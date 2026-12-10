import type { Board } from "../engine/types";

export type Viewbox = [west: number, south: number, east: number, north: number];

const EARTH_RADIUS_KM = 6371;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in km (Haversine). */
export function haversineKm(a: { lon: number; lat: number }, b: { lon: number; lat: number }): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Mean position of every pin on the Board, or null when it has none. */
export function boardCenter(board: Board): { lon: number; lat: number } | null {
  const pins = [...board.anchors, ...board.homes];
  if (pins.length === 0) return null;
  return {
    lon: pins.reduce((s, p) => s + p.lon, 0) / pins.length,
    lat: pins.reduce((s, p) => s + p.lat, 0) / pins.length,
  };
}

/** "~4 km from board", "<1 km from board". */
export function distanceTag(km: number): string {
  if (!Number.isFinite(km) || km < 0) return "";
  if (km < 1) return "<1 km from board";
  return `~${Math.round(km).toLocaleString("en-US")} km from board`;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Board pins' bounding box padded by `pad` degrees, clamped to valid ranges, or null for an empty Board. */
export function paddedBoardViewbox(board: Board, pad = 0.25): Viewbox | null {
  const pins = [...board.anchors, ...board.homes];
  if (pins.length === 0) return null;
  const lons = pins.map((p) => p.lon);
  const lats = pins.map((p) => p.lat);
  return [
    clamp(Math.min(...lons) - pad, -180, 180),
    clamp(Math.min(...lats) - pad, -90, 90),
    clamp(Math.max(...lons) + pad, -180, 180),
    clamp(Math.max(...lats) + pad, -90, 90),
  ];
}

/** True for 4 finite numbers in lon/lat range with a non-zero area. */
export function isValidViewbox(v: unknown): v is Viewbox {
  if (!Array.isArray(v) || v.length !== 4 || !v.every((n) => typeof n === "number" && Number.isFinite(n))) return false;
  const [w, s, e, n] = v as number[];
  return w >= -180 && w <= 180 && e >= -180 && e <= 180 && s >= -90 && s <= 90 && n >= -90 && n <= 90 && w !== e && s !== n;
}
