import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Anchor, Board, Home } from "../engine/types";
import { LIMITS } from "../validation/limits";
import { boundsOf } from "./map/MapView";
import {
  addPlace,
  boardReducer,
  HELPER_LIMIT_MESSAGE,
  HOME_LIMIT_MESSAGE,
  initialState,
  type SearchedPlace,
} from "./state";

const lon = fc.double({ min: -180, max: 180, noNaN: true, noDefaultInfinity: true });
const lat = fc.double({ min: -90, max: 90, noNaN: true, noDefaultInfinity: true });
const place: fc.Arbitrary<SearchedPlace> = fc.record({
  label: fc.string({ minLength: 0, maxLength: 120, unit: "binary" }),
  lon,
  lat,
});
const board = (nHomes: number, nAnchors: number): Board => ({
  homes: Array.from({ length: nHomes }, (_, i): Home => ({ id: `h${i}`, lon: 72.5, lat: 23 })),
  anchors: Array.from({ length: nAnchors }, (_, i): Anchor => ({
    id: `a${i}`,
    type: "Caregiver",
    lon: 72.5,
    lat: 23,
    allowedMinutes: 20,
  })),
});

describe("Property 7: Adding a place respects limits", () => {
  // Feature: careradius-ux-redesign, Property 7: Adding a place respects limits
  // **Validates: Requirements 3.4, 3.5, 3.6**
  it("adds below the limit, otherwise returns a remove-one-first message and never exceeds the limit", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 6 }), fc.integer({ min: 0, max: 8 }), place, fc.constantFrom("home", "helper" as const), (nh, na, p, kind) => {
        const b = board(nh, na);
        const r = addPlace(b, p, kind as "home" | "helper");
        const full = kind === "home" ? nh >= LIMITS.maxHomes : na >= LIMITS.maxAnchors;
        if (full) {
          expect(r.action).toBeUndefined();
          expect(r.message).toBe(kind === "home" ? HOME_LIMIT_MESSAGE : HELPER_LIMIT_MESSAGE);
          expect(r.message).toMatch(/Remove one first/);
          return;
        }
        expect(r.message).toBeUndefined();
        const label = [...p.label].slice(0, LIMITS.maxLabel).join("");
        if (kind === "home") {
          expect(r.action).toEqual({ type: "addHome", home: { label, lon: p.lon, lat: p.lat } });
        } else {
          expect(r.action).toMatchObject({ type: "addAnchor", anchor: { label, lon: p.lon, lat: p.lat } });
        }
        // Applying the action grows exactly one list by one and stays within limits.
        const s = { ...initialState(), board: b };
        const next = boardReducer(s, r.action!);
        expect(next.board.homes.length).toBe(nh + (kind === "home" ? 1 : 0));
        expect(next.board.anchors.length).toBe(na + (kind === "helper" ? 1 : 0));
        if (kind === "home") expect(next.board.homes.length).toBeLessThanOrEqual(LIMITS.maxHomes);
        else expect(next.board.anchors.length).toBeLessThanOrEqual(LIMITS.maxAnchors);
      }),
      { numRuns: 200 },
    );
  });
});

describe("Property 8: Bounds contain all pins", () => {
  // Feature: careradius-ux-redesign, Property 8: Bounds contain all pins
  // **Validates: Requirements 3.7**
  it("boundsOf contains every pin and is tight", () => {
    fc.assert(
      fc.property(fc.array(fc.record({ lon, lat }), { minLength: 1, maxLength: 8 }), (pins) => {
        const [[w, s], [e, n]] = boundsOf(pins)!;
        for (const p of pins) {
          expect(p.lon).toBeGreaterThanOrEqual(w);
          expect(p.lon).toBeLessThanOrEqual(e);
          expect(p.lat).toBeGreaterThanOrEqual(s);
          expect(p.lat).toBeLessThanOrEqual(n);
        }
        expect(pins.some((p) => p.lon === w)).toBe(true);
        expect(pins.some((p) => p.lon === e)).toBe(true);
        expect(pins.some((p) => p.lat === s)).toBe(true);
        expect(pins.some((p) => p.lat === n)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });
});
