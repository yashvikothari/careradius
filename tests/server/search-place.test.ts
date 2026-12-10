import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

import {
  BUSY_MESSAGE,
  USER_AGENT,
  createIpLimiter,
  createSearchPlaceHandler,
  createThrottle,
  parseQuery,
  parseViewbox,
  sanitizePlaces,
  upstreamUrl,
  type SearchPlaceDeps,
} from "../../src/server/search-place";
import { DELETE, GET, PATCH, POST, PUT } from "../../app/api/search-place/route";

const RUNS = { numRuns: 100 };

function okFetch(body: unknown): ReturnType<typeof vi.fn> {
  return vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
}

function makeHandler(over: Partial<SearchPlaceDeps> = {}) {
  const deps: SearchPlaceDeps = {
    fetch: okFetch([]) as unknown as typeof fetch,
    now: () => 0,
    throttle: () => true,
    ipLimit: () => true,
    timeoutMs: 6000,
    ...over,
  };
  return createSearchPlaceHandler(deps);
}

function req(q: string | null, init?: RequestInit): Request {
  const url = new URL("https://example.test/api/search-place");
  if (q !== null) url.searchParams.set("q", q);
  return new Request(url, init);
}

beforeEach(() => {
  // No test may touch the network.
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("network access is forbidden in tests");
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("parseQuery", () => {
  it("rejects missing, empty, 1-char, whitespace-only and 101-char queries", () => {
    expect(parseQuery(null)).toBeNull();
    expect(parseQuery("")).toBeNull();
    expect(parseQuery("a")).toBeNull();
    expect(parseQuery("   ")).toBeNull();
    expect(parseQuery(" a ")).toBeNull();
    expect(parseQuery("a".repeat(101))).toBeNull();
  });
  it("accepts 2 and 100 chars and trims", () => {
    expect(parseQuery("ab")).toBe("ab");
    expect(parseQuery("a".repeat(100))).toBe("a".repeat(100));
    expect(parseQuery("  Paris  ")).toBe("Paris");
  });
});

describe("handler validation", () => {
  it.each([[null], [""], ["a"], ["   "], ["a".repeat(101)]])("returns 400 for %j without fetching", async (q) => {
    const fetchMock = okFetch([]);
    const res = await makeHandler({ fetch: fetchMock as unknown as typeof fetch })(req(q));
    expect(res.status).toBe(400);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("handler success path", () => {
  it("calls the exact upstream URL with the User-Agent and returns sanitized places", async () => {
    const upstream = [
      { display_name: "Berlin, Germany", lon: "13.4", lat: "52.5", extra: "x", place_id: 1 },
      { display_name: "Bad", lon: "999", lat: "0" },
      { display_name: "", lon: "1", lat: "1" },
    ];
    const fetchMock = okFetch(upstream);
    const res = await makeHandler({ fetch: fetchMock as unknown as typeof fetch })(req("  Café & Bar  "));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ places: [{ label: "Berlin, Germany", lon: 13.4, lat: 52.5 }] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent("Café & Bar")}`,
    );
    expect((init.headers as Record<string, string>)["User-Agent"]).toBe(
      "CareRadius/1.0 (+https://preview-bcfb--careradius.amplify.app)",
    );
    expect(USER_AGENT).toBe("CareRadius/1.0 (+https://preview-bcfb--careradius.amplify.app)");
  });
});

describe("sanitizePlaces", () => {
  it("caps at 5, drops bad coordinates and labels, caps label length, strips extra keys", () => {
    const items = [
      { display_name: "A", lon: 1, lat: 2, junk: true },
      { display_name: "B", lon: "181", lat: 0 },
      { display_name: "C", lon: 0, lat: -91 },
      { display_name: "D", lon: "abc", lat: 0 },
      { display_name: "E", lon: null, lat: 0 },
      { lon: 0, lat: 0 },
      { display_name: "x".repeat(500), lon: 3, lat: 4 },
      ...Array.from({ length: 10 }, (_, i) => ({ display_name: `P${i}`, lon: i, lat: i })),
    ];
    const out = sanitizePlaces(items);
    expect(out).toHaveLength(5);
    expect(out[0]).toEqual({ label: "A", lon: 1, lat: 2 });
    expect(out[1].label).toHaveLength(200);
    expect(sanitizePlaces({ not: "array" })).toEqual([]);
    expect(sanitizePlaces(null)).toEqual([]);
  });
});

describe("upstream failures", () => {
  it("maps a thrown fetch error to the friendly message", async () => {
    const f = vi.fn(async () => {
      throw new Error("boom");
    });
    const res = await makeHandler({ fetch: f as unknown as typeof fetch })(req("Paris"));
    expect(res.status).toBe(503);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: BUSY_MESSAGE });
  });
  it("maps a non-OK upstream response to the friendly message", async () => {
    const f = vi.fn(async () => new Response("nope", { status: 500 }));
    const res = await makeHandler({ fetch: f as unknown as typeof fetch })(req("Paris"));
    expect(res.status).toBe(503);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({
      error: "Place search is busy right now. You can also tap anywhere on the map to place a pin.",
    });
  });
  it("maps malformed JSON to the friendly message", async () => {
    const f = vi.fn(async () => new Response("not json", { status: 200 }));
    const res = await makeHandler({ fetch: f as unknown as typeof fetch })(req("Paris"));
    expect(res.status).toBe(503);
  });
  it("aborts a hanging upstream after timeoutMs and returns the friendly message", async () => {
    const f = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    const res = await makeHandler({ fetch: f as unknown as typeof fetch, timeoutMs: 30 })(req("Paris"));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: BUSY_MESSAGE });
    const init = f.mock.calls[0][1] as RequestInit;
    expect(init.signal?.aborted).toBe(true);
  });
});

describe("throttle and per-IP limit in handler", () => {
  it("returns 429 with no-store and does not fetch when throttled", async () => {
    const f = okFetch([]);
    const res = await makeHandler({ fetch: f as unknown as typeof fetch, throttle: () => false })(req("Paris"));
    expect(res.status).toBe(429);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: BUSY_MESSAGE });
    expect(f).not.toHaveBeenCalled();
  });
  it("returns 429 when the IP limiter denies, keyed by x-forwarded-for", async () => {
    const f = okFetch([]);
    const seen: string[] = [];
    const handler = makeHandler({
      fetch: f as unknown as typeof fetch,
      ipLimit: (ip) => {
        seen.push(ip);
        return false;
      },
    });
    const res = await handler(req("Paris", { headers: { "x-forwarded-for": "1.1.1.1, 2.2.2.2" } }));
    expect(res.status).toBe(429);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(seen).toEqual(["2.2.2.2"]);
    expect(f).not.toHaveBeenCalled();
  });
  it("end to end: second request within 1s is throttled, then allowed after 1s", async () => {
    let t = 10_000;
    const now = () => t;
    const f = okFetch([]);
    const handler = makeHandler({
      fetch: f as unknown as typeof fetch,
      now,
      throttle: createThrottle(now, 1000),
      ipLimit: createIpLimiter(now, 10, 60_000),
    });
    expect((await handler(req("Paris"))).status).toBe(200);
    t += 500;
    expect((await handler(req("Paris"))).status).toBe(429);
    t += 500;
    expect((await handler(req("Paris"))).status).toBe(200);
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("end to end: the 11th request from one IP in a window gets 429", async () => {
    let t = 0;
    const now = () => t;
    const handler = makeHandler({
      now,
      throttle: () => true,
      ipLimit: createIpLimiter(now, 10, 60_000),
    });
    for (let i = 0; i < 10; i++) {
      expect((await handler(req("Paris", { headers: { "x-forwarded-for": "9.9.9.9" } }))).status).toBe(200);
    }
    expect((await handler(req("Paris", { headers: { "x-forwarded-for": "9.9.9.9" } }))).status).toBe(429);
    t = 60_000;
    expect((await handler(req("Paris", { headers: { "x-forwarded-for": "9.9.9.9" } }))).status).toBe(200);
  });
});

describe("method handling", () => {
  it("handler returns 405 with no-store for non-GET", async () => {
    const res = await makeHandler()(req("Paris", { method: "POST" }));
    expect(res.status).toBe(405);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
  it("route exports return 405 with no-store for POST/PUT/PATCH/DELETE", async () => {
    for (const h of [POST, PUT, PATCH, DELETE]) {
      const res = await h();
      expect(res.status).toBe(405);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(res.headers.get("Allow")).toBe("GET");
    }
  });
  it("route GET validates input (400) without any network access", async () => {
    const res = await GET(req("a"));
    expect(res.status).toBe(400);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("properties", () => {
  it("Feature: careradius-ux-redesign, Property 2: Query validation boundary", () => {
    // **Validates: Requirements 2.1, 2.2**
    fc.assert(
      fc.property(fc.string({ maxLength: 300 }), fc.string({ maxLength: 4 }), (s, ws) => {
        for (const raw of [s, `${ws}${s}${ws}`]) {
          const t = raw.trim();
          const expected = t.length >= 2 && t.length <= 100 ? t : null;
          expect(parseQuery(raw)).toBe(expected);
        }
      }),
      RUNS,
    );
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 130 }), (n) => {
        const r = parseQuery("a".repeat(n));
        expect(r !== null).toBe(n >= 2 && n <= 100);
      }),
      RUNS,
    );
  });

  it("Feature: careradius-ux-redesign, Property 3: Sanitization output is bounded and clean", () => {
    // **Validates: Requirements 2.5, 2.6, 2.7**
    const coord = fc.oneof(
      fc.double({ noNaN: false }),
      fc.double({ min: -200, max: 200 }).map(String),
      fc.constant(null),
      fc.string(),
    );
    const item = fc.oneof(
      fc.record(
        { display_name: fc.oneof(fc.string({ maxLength: 400 }), fc.integer()), name: fc.string(), lon: coord, lat: coord, extra: fc.anything() },
        { requiredKeys: [] },
      ),
      fc.anything(),
    );
    fc.assert(
      fc.property(fc.oneof(fc.array(item, { maxLength: 20 }), fc.anything()), (input) => {
        const out = sanitizePlaces(input);
        expect(out.length).toBeLessThanOrEqual(5);
        for (const p of out) {
          expect(Object.keys(p).sort()).toEqual(["label", "lat", "lon"]);
          expect(typeof p.label).toBe("string");
          expect(p.label.length).toBeGreaterThan(0);
          expect(p.label.length).toBeLessThanOrEqual(200);
          expect(Number.isFinite(p.lon)).toBe(true);
          expect(Number.isFinite(p.lat)).toBe(true);
          expect(p.lon).toBeGreaterThanOrEqual(-180);
          expect(p.lon).toBeLessThanOrEqual(180);
          expect(p.lat).toBeGreaterThanOrEqual(-90);
          expect(p.lat).toBeLessThanOrEqual(90);
        }
      }),
      RUNS,
    );
  });

  it("Feature: careradius-ux-redesign, Property 4: Upstream throttle spacing", () => {
    // **Validates: Requirements 2.11**
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 5000 }), { maxLength: 60 }), (deltas) => {
        let t = 0;
        const throttle = createThrottle(() => t, 1000);
        const allowed: number[] = [];
        for (const d of deltas) {
          t += d;
          if (throttle()) allowed.push(t);
        }
        for (let i = 1; i < allowed.length; i++) {
          expect(allowed[i] - allowed[i - 1]).toBeGreaterThanOrEqual(1000);
        }
      }),
      RUNS,
    );
  });

  it("Feature: careradius-ux-redesign, Property 5: Per-IP limiter bound", () => {
    // **Validates: Requirements 2.12, 2.13**
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 20 }),
        fc.array(fc.integer({ min: 0, max: 5000 }), { maxLength: 80 }),
        (max, deltas) => {
          const windowMs = 60_000;
          let t = 0;
          const limit = createIpLimiter(() => t, max, windowMs);
          let allowed = 0;
          for (const d of deltas) {
            t += d; // total span stays below one window (80 * 5000 > 60000 is possible, so clamp)
            if (t >= windowMs) break;
            if (limit("1.2.3.4")) allowed++;
          }
          expect(allowed).toBeLessThanOrEqual(max);
        },
      ),
      RUNS,
    );
  });

  it("Feature: careradius-ux-redesign, Property 6: No query or coordinate logging", async () => {
    // **Validates: Requirements 2.14**
    const methods = ["log", "info", "warn", "error", "debug", "trace"] as const;
    const spies = methods.map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const lonArb = fc.integer({ min: -17_999_999, max: 17_999_999 }).map((n) => n / 100_000);
    const latArb = fc.integer({ min: -8_999_999, max: 8_999_999 }).map((n) => n / 100_000);
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 2, maxLength: 30 }).map((s) => `zq${s.trim() || "x"}`),
        fc.array(fc.tuple(lonArb, latArb), { minLength: 1, maxLength: 5 }),
        fc.boolean(),
        async (query, coords, fail) => {
          spies.forEach((s) => s.mockClear());
          const upstream = coords.map(([lon, lat], i) => ({ display_name: `Place ${i}`, lon: String(lon), lat: String(lat) }));
          const f = fail
            ? vi.fn(async () => {
                throw new Error("upstream down");
              })
            : okFetch(upstream);
          await makeHandler({ fetch: f as unknown as typeof fetch })(req(query));
          const logged = spies.flatMap((s) => s.mock.calls).map((args) => args.map((a) => String(a)).join(" "));
          for (const line of logged) {
            expect(line).not.toContain(query);
            for (const [lon, lat] of coords) {
              expect(line).not.toContain(String(lon));
              expect(line).not.toContain(String(lat));
            }
          }
        },
      ),
      RUNS,
    );
  });
});

describe("viewbox (local bias)", () => {
  it("accepts 4 finite numbers in range and rounds them to 4 decimals", () => {
    expect(parseViewbox("72.4,22.9,72.7,23.2")).toEqual([72.4, 22.9, 72.7, 23.2]);
    expect(parseViewbox("72.123456,22.987654,72.5,23.1")).toEqual([72.1235, 22.9877, 72.5, 23.1]);
    expect(parseViewbox("-180,-90,180,90")).toEqual([-180, -90, 180, 90]);
  });

  it("ignores malformed or out-of-range values", () => {
    for (const bad of [null, "", "1,2,3", "1,2,3,4,5", "a,b,c,d", "72,23,,24", "181,0,182,1", "0,-91,1,0", "0,0,0,1", "0,1,1,1", "NaN,0,1,1", "Infinity,0,1,1", "x".repeat(101)]) {
      expect(parseViewbox(bad), String(bad)).toBeNull();
    }
  });

  it("forwards a valid viewbox without bounded=1, and omits it otherwise", async () => {
    expect(upstreamUrl("Bopal", [72.4, 22.9, 72.7, 23.2])).toBe(
      "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=Bopal&viewbox=72.4,22.9,72.7,23.2",
    );
    const fetchSpy = okFetch([]);
    const handler = makeHandler({ fetch: fetchSpy as unknown as typeof fetch });
    const url = new URL("https://example.test/api/search-place");
    url.searchParams.set("q", "Bopal");
    url.searchParams.set("viewbox", "72.4,22.9,72.7,23.2");
    const res = await handler(new Request(url));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const sent = String((fetchSpy.mock.calls[0] as unknown[])[0]);
    expect(sent).toContain("&viewbox=72.4,22.9,72.7,23.2");
    expect(sent).not.toContain("bounded");

    const bad = new URL(url);
    bad.searchParams.set("viewbox", "999,0,1,1");
    await handler(new Request(bad));
    expect(String((fetchSpy.mock.calls[1] as unknown[])[0])).not.toContain("viewbox");
  });

  it("never logs the viewbox, query or coordinates", async () => {
    const spies = (["log", "info", "warn", "error", "debug", "trace"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const handler = makeHandler({ fetch: okFetch([{ display_name: "Bopal, Ahmedabad", lon: "72.4655", lat: "23.0333" }]) as unknown as typeof fetch });
    const url = new URL("https://example.test/api/search-place");
    url.searchParams.set("q", "SecretPlace");
    url.searchParams.set("viewbox", "72.4111,22.9222,72.7333,23.2444");
    await handler(new Request(url));
    const logged = spies.flatMap((s) => s.mock.calls.flat().map(String)).join(" ");
    for (const v of ["SecretPlace", "72.4111", "22.9222", "72.4655", "23.0333"]) expect(logged).not.toContain(v);
  });
});
