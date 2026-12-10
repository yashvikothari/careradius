import "server-only";

import { extractClientIp } from "../client-ip";

export interface PlaceResult {
  label: string;
  lon: number;
  lat: number;
}

export const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
export const USER_AGENT = "CareRadius/1.0 (+https://preview-bcfb--careradius.amplify.app)";
export const UPSTREAM_TIMEOUT_MS = 6000;
export const MIN_QUERY_LENGTH = 2;
export const MAX_QUERY_LENGTH = 100;
export const MAX_PLACES = 5;
export const MAX_LABEL_LENGTH = 200;
export const THROTTLE_GAP_MS = 1000;
export const IP_LIMIT_MAX = 10;
export const IP_LIMIT_WINDOW_MS = 60_000;
const IP_LIMITER_MAX_KEYS = 1000;

export const BUSY_MESSAGE =
  "Place search is busy right now. You can also tap anywhere on the map to place a pin.";
export const BAD_QUERY_MESSAGE = "Enter a place name between 2 and 100 characters.";

/** Trimmed query when its trimmed length is 2..100, otherwise null. */
export function parseQuery(raw: string | null): string | null {
  if (typeof raw !== "string") return null;
  const q = raw.trim();
  return q.length >= MIN_QUERY_LENGTH && q.length <= MAX_QUERY_LENGTH ? q : null;
}

/** [west, south, east, north] when raw is 4 finite numbers in lon/lat range, otherwise null (ignored). */
export function parseViewbox(raw: string | null): [number, number, number, number] | null {
  if (typeof raw !== "string" || raw.length > 100) return null;
  const parts = raw.split(",");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (p.trim() === "" ? NaN : Number(p)));
  if (!nums.every(Number.isFinite)) return null;
  const [west, south, east, north] = nums;
  if ([west, east].some((x) => x < -180 || x > 180)) return null;
  if ([south, north].some((y) => y < -90 || y > 90)) return null;
  if (west === east || south === north) return null;
  // 4 decimals (about 11 m) is plenty for biasing results; nothing more precise leaves the server.
  return nums.map((n) => Math.round(n * 1e4) / 1e4) as [number, number, number, number];
}

/** Nominatim search URL. A viewbox biases results toward it without bounding them (no bounded=1). */
export function upstreamUrl(q: string, viewbox: [number, number, number, number] | null): string {
  const base = `${NOMINATIM_URL}?format=jsonv2&limit=5&q=${encodeURIComponent(q)}`;
  return viewbox ? `${base}&viewbox=${viewbox.join(",")}` : base;
}

function toCoordinate(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Keeps at most 5 valid {label, lon, lat} items; invalid items are dropped. */
export function sanitizePlaces(upstream: unknown): PlaceResult[] {
  if (!Array.isArray(upstream)) return [];
  const out: PlaceResult[] = [];
  for (const item of upstream) {
    if (out.length >= MAX_PLACES) break;
    if (typeof item !== "object" || item === null) continue;
    const rec = item as Record<string, unknown>;
    const lon = toCoordinate(rec.lon);
    const lat = toCoordinate(rec.lat);
    if (lon === null || lat === null) continue;
    if (lon < -180 || lon > 180 || lat < -90 || lat > 90) continue;
    const rawLabel = typeof rec.display_name === "string" ? rec.display_name : rec.name;
    if (typeof rawLabel !== "string") continue;
    const label = rawLabel.trim().slice(0, MAX_LABEL_LENGTH);
    if (label === "") continue;
    out.push({ label, lon, lat });
  }
  return out;
}

/** Returns a function that yields true (and records the call) at most once per minGapMs. */
export function createThrottle(now: () => number, minGapMs: number): () => boolean {
  let last = Number.NEGATIVE_INFINITY;
  return () => {
    const t = now();
    if (t - last < minGapMs) return false;
    last = t;
    return true;
  };
}

/** In-memory fixed-window limiter keyed by IP. Returns true when the request is allowed. */
export function createIpLimiter(
  now: () => number,
  max: number,
  windowMs: number,
): (ip: string) => boolean {
  const windows = new Map<string, { start: number; count: number }>();
  return (ip) => {
    const t = now();
    if (windows.size >= IP_LIMITER_MAX_KEYS) {
      for (const [key, w] of windows) {
        if (t - w.start >= windowMs) windows.delete(key);
      }
      if (windows.size >= IP_LIMITER_MAX_KEYS) windows.clear();
    }
    const w = windows.get(ip);
    if (!w || t - w.start >= windowMs) {
      windows.set(ip, { start: t, count: 1 });
      return true;
    }
    if (w.count >= max) return false;
    w.count += 1;
    return true;
  };
}

export interface SearchPlaceDeps {
  fetch: typeof fetch;
  now: () => number;
  throttle: () => boolean;
  ipLimit: (ip: string) => boolean;
  timeoutMs: number;
}

const HEADERS = { "Cache-Control": "no-store" } as const;

function json(body: unknown, status: number, extra?: Record<string, string>): Response {
  return Response.json(body, { status, headers: { ...HEADERS, ...extra } });
}

function busy(status: number): Response {
  return json({ error: BUSY_MESSAGE }, status);
}

export function createSearchPlaceHandler(deps: SearchPlaceDeps): (req: Request) => Promise<Response> {
  return async (req) => {
    if (req.method !== "GET") {
      return json({ error: "Method not allowed." }, 405, { Allow: "GET" });
    }
    let raw: string | null;
    let rawViewbox: string | null;
    try {
      const params = new URL(req.url).searchParams;
      raw = params.get("q");
      rawViewbox = params.get("viewbox");
    } catch {
      raw = null;
      rawViewbox = null;
    }
    const q = parseQuery(raw);
    if (q === null) return json({ error: BAD_QUERY_MESSAGE }, 400);

    const ip = extractClientIp(req.headers.get("x-forwarded-for"));
    if (!deps.ipLimit(ip)) return busy(429);
    if (!deps.throttle()) return busy(429);

    try {
      const url = upstreamUrl(q, parseViewbox(rawViewbox));
      const res = await deps.fetch(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: AbortSignal.timeout(deps.timeoutMs),
        cache: "no-store",
      });
      if (!res.ok) return busy(503);
      const data: unknown = await res.json();
      return json({ places: sanitizePlaces(data) }, 200);
    } catch {
      return busy(503);
    }
  };
}

const defaultNow = () => Date.now();

export const searchPlaceGet = createSearchPlaceHandler({
  fetch: (input, init) => fetch(input, init),
  now: defaultNow,
  throttle: createThrottle(defaultNow, THROTTLE_GAP_MS),
  ipLimit: createIpLimiter(defaultNow, IP_LIMIT_MAX, IP_LIMIT_WINDOW_MS),
  timeoutMs: UPSTREAM_TIMEOUT_MS,
});

export function methodNotAllowed(): Response {
  return json({ error: "Method not allowed." }, 405, { Allow: "GET" });
}
