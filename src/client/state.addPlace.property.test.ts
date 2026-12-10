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
  inferHelperType,
  initialState,
  shortPlaceLabel,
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
        const label = shortPlaceLabel(p.label);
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

describe("shortPlaceLabel", () => {
  it("keeps the first two address parts for the board", () => {
    expect(
      shortPlaceLabel("Makarba, Sarkhej-Okaf, Ahmedabad City Taluka, Ahmedabad, Gujarat, 380051, India"),
    ).toBe("Makarba, Sarkhej-Okaf");
    expect(shortPlaceLabel("Karnavati Club,  Makarba , Ahmedabad")).toBe("Karnavati Club, Makarba");
    expect(shortPlaceLabel("Bopal")).toBe("Bopal");
    expect(shortPlaceLabel(" , ,")).toBe("");
  });

  it("cuts long names to the label limit with an ellipsis", () => {
    const s = shortPlaceLabel(`${"A".repeat(60)}, Gujarat`);
    expect([...s]).toHaveLength(LIMITS.maxLabel);
    expect(s.endsWith("\u2026")).toBe(true);
  });

  it("never exceeds the label limit and is built from the leading parts", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200, unit: "binary" }), (full) => {
        const s = shortPlaceLabel(full);
        expect([...s].length).toBeLessThanOrEqual(LIMITS.maxLabel);
        expect(s.includes(",") ? s.split(",").length : 1).toBeLessThanOrEqual(2);
      }),
      { numRuns: 200 },
    );
  });
});

describe("inferHelperType", () => {
  it("guesses Hospital, Office or Caregiver from the place name, ignoring case", () => {
    for (const n of ["Zydus Hospitals, Thaltej", "SAL HOSPITAL", "City Clinic", "Apollo Pharmacy", "AIIMS Trauma Centre", "Sterling Medical", "Shalby", "CIMS Nursing Home", "Dr Shah (doctor)", "Primary Health Centre"]) {
      expect(inferHelperType(n), n).toEqual({ type: "Hospital", allowedMinutes: 20 });
    }
    for (const n of ["GIFT City Business Hub", "Infocity IT Park", "Prahladnagar Corporate Road", "Gujarat College", "DPS School", "IIM Campus", "Tech Park One", "Head Office"]) {
      expect(inferHelperType(n), n).toEqual({ type: "Office", allowedMinutes: 30 });
    }
    for (const n of ["Makarba, Sarkhej-Okaf", "Maninagar", ""]) {
      expect(inferHelperType(n), n).toEqual({ type: "Caregiver", allowedMinutes: 20 });
    }
  });

  it("is used when a searched place is added as a helper", () => {
    const r = addPlace({ anchors: [], homes: [] }, { label: "Zydus Hospitals, Thaltej, Ahmedabad", lon: 72.5, lat: 23 }, "helper");
    expect(r.action).toEqual({
      type: "addAnchor",
      anchor: { type: "Hospital", allowedMinutes: 20, label: "Zydus Hospitals, Thaltej", lon: 72.5, lat: 23 },
    });
  });
});
