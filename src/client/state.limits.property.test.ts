import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { boardReducer, initialState, type BoardAction, type BoardState } from "./state";
import { LIMITS } from "../validation/limits";

// Feature: care-radius-resilience-engine, Property 24: UI reducer respects Board limits
// **Validates: Requirements 3.2, 11.9**

const TYPES = ["Caregiver", "Hospital", "Office", "Park"] as const;

// Mix of valid and out-of-range / malformed values.
const arbLon = fc.oneof(fc.double({ min: -180, max: 180, noNaN: true }), fc.double({ min: -1000, max: 1000 }), fc.constant(NaN));
const arbLat = fc.oneof(fc.double({ min: -90, max: 90, noNaN: true }), fc.double({ min: -1000, max: 1000 }), fc.constant(Infinity));
const arbAllowed = fc.oneof(fc.integer({ min: 1, max: 30 }), fc.integer({ min: -5, max: 100 }), fc.double({ min: 0, max: 40 }));
const arbLabel = fc.option(fc.string({ maxLength: 60 }), { nil: undefined });
const arbType = fc.oneof(fc.constantFrom(...TYPES), fc.constant("Bogus" as never));
const arbIdx = fc.nat(10);

type Spec =
  | { k: "addAnchor"; type: (typeof TYPES)[number]; label?: string; lon: number; lat: number; allowed: number }
  | { k: "addHome"; label?: string; lon: number; lat: number }
  | { k: "moveAnchor" | "moveHome"; i: number; lon: number; lat: number }
  | { k: "removeAnchor" | "removeHome"; i: number }
  | { k: "editAnchor"; i: number; patch: Record<string, unknown> }
  | { k: "editHome"; i: number; patch: Record<string, unknown> }
  | { k: "toggle"; i: number }
  | { k: "buffer"; b: number };

const arbSpec: fc.Arbitrary<Spec> = fc.oneof(
  { weight: 4, arbitrary: fc.record({ k: fc.constant("addAnchor" as const), type: arbType, label: arbLabel, lon: arbLon, lat: arbLat, allowed: arbAllowed }) as fc.Arbitrary<Spec> },
  { weight: 3, arbitrary: fc.record({ k: fc.constant("addHome" as const), label: arbLabel, lon: arbLon, lat: arbLat }) as fc.Arbitrary<Spec> },
  fc.record({ k: fc.constantFrom("moveAnchor" as const, "moveHome" as const), i: arbIdx, lon: arbLon, lat: arbLat }),
  { weight: 4, arbitrary: fc.record({ k: fc.constantFrom("removeAnchor" as const, "removeHome" as const), i: arbIdx }) },
  fc.record({
    k: fc.constant("editAnchor" as const),
    i: arbIdx,
    patch: fc.record({ type: arbType, label: arbLabel, lon: arbLon, lat: arbLat, allowedMinutes: arbAllowed }, { requiredKeys: [] }),
  }),
  fc.record({
    k: fc.constant("editHome" as const),
    i: arbIdx,
    patch: fc.record({ label: arbLabel, lon: arbLon, lat: arbLat }, { requiredKeys: [] }),
  }),
  fc.record({ k: fc.constant("toggle" as const), i: arbIdx }),
  fc.record({ k: fc.constant("buffer" as const), b: fc.integer({ min: -5, max: 15 }) }),
);

function toAction(s: Spec, st: BoardState): BoardAction {
  const { anchors, homes } = st.board;
  const aId = anchors.length ? anchors[s.k.length * 0 + (("i" in s ? s.i : 0) % anchors.length)].id : "none";
  const hId = homes.length ? homes[("i" in s ? s.i : 0) % homes.length].id : "none";
  switch (s.k) {
    case "addAnchor":
      return { type: "addAnchor", anchor: { type: s.type, label: s.label, lon: s.lon, lat: s.lat, allowedMinutes: s.allowed } };
    case "addHome":
      return { type: "addHome", home: { label: s.label, lon: s.lon, lat: s.lat } };
    case "moveAnchor":
      return { type: "moveAnchor", id: aId, lon: s.lon, lat: s.lat };
    case "moveHome":
      return { type: "moveHome", id: hId, lon: s.lon, lat: s.lat };
    case "removeAnchor":
      return { type: "removeAnchor", id: aId };
    case "removeHome":
      return { type: "removeHome", id: hId };
    case "editAnchor":
      return { type: "editAnchor", id: aId, patch: s.patch as never };
    case "editHome":
      return { type: "editHome", id: hId, patch: s.patch as never };
    case "toggle":
      return { type: "toggleDisabled", id: aId };
    case "buffer":
      return { type: "setBuffer", buffer: s.b };
  }
}

function assertWithinLimits(st: BoardState) {
  const { anchors, homes } = st.board;
  expect(anchors.length).toBeGreaterThanOrEqual(LIMITS.minAnchors);
  expect(anchors.length).toBeLessThanOrEqual(LIMITS.maxAnchors);
  expect(homes.length).toBeGreaterThanOrEqual(LIMITS.minHomes);
  expect(homes.length).toBeLessThanOrEqual(LIMITS.maxHomes);
  for (const a of anchors) {
    expect(Number.isInteger(a.allowedMinutes)).toBe(true);
    expect(a.allowedMinutes).toBeGreaterThanOrEqual(LIMITS.minAllowed);
    expect(a.allowedMinutes).toBeLessThanOrEqual(LIMITS.maxAllowed);
    expect(Number.isFinite(a.lon) && Math.abs(a.lon) <= 180).toBe(true);
    expect(Number.isFinite(a.lat) && Math.abs(a.lat) <= 90).toBe(true);
    expect(TYPES).toContain(a.type);
    expect([...(a.label ?? "")].length).toBeLessThanOrEqual(LIMITS.maxLabel);
  }
  for (const h of homes) {
    expect(Number.isFinite(h.lon) && Math.abs(h.lon) <= 180).toBe(true);
    expect(Number.isFinite(h.lat) && Math.abs(h.lat) <= 90).toBe(true);
    expect([...(h.label ?? "")].length).toBeLessThanOrEqual(LIMITS.maxLabel);
  }
  expect(new Set(anchors.map((a) => a.id)).size).toBe(anchors.length);
  expect(new Set(homes.map((h) => h.id)).size).toBe(homes.length);
  expect(st.buffer).toBeGreaterThanOrEqual(0);
  expect(st.buffer).toBeLessThanOrEqual(10);
}

describe("Property 24: UI reducer respects Board limits", () => {
  it("random action sequences never leave the Board outside LIMITS", () => {
    fc.assert(
      fc.property(fc.array(arbSpec, { maxLength: 40 }), (specs) => {
        let st = initialState();
        for (const s of specs) {
          st = boardReducer(st, toAction(s, st));
          assertWithinLimits(st);
        }
      }),
      { numRuns: 200 },
    );
  });

  it("over-limit actions return the identical state object", () => {
    fc.assert(
      fc.property(fc.array(arbSpec, { maxLength: 30 }), arbSpec, (specs, last) => {
        let st = initialState();
        for (const s of specs) st = boardReducer(st, toAction(s, st));
        const { anchors, homes } = st.board;
        const action = toAction(last, st);
        const overLimit =
          (action.type === "addAnchor" && anchors.length >= LIMITS.maxAnchors) ||
          (action.type === "addHome" && homes.length >= LIMITS.maxHomes) ||
          (action.type === "removeAnchor" && anchors.length <= LIMITS.minAnchors) ||
          (action.type === "removeHome" && homes.length <= LIMITS.minHomes);
        if (overLimit) expect(boardReducer(st, action)).toBe(st);
        return true;
      }),
      { numRuns: 200 },
    );
  });

  it("adding past the maximum and removing below the minimum leave state unchanged", () => {
    let st = initialState();
    for (let i = 0; i < 10; i++) {
      st = boardReducer(st, { type: "addAnchor", anchor: { type: "Park", lon: 72.5, lat: 23, allowedMinutes: 10 } });
      st = boardReducer(st, { type: "addHome", home: { lon: 72.5, lat: 23 } });
    }
    expect(st.board.anchors).toHaveLength(LIMITS.maxAnchors);
    expect(st.board.homes).toHaveLength(LIMITS.maxHomes);
    expect(boardReducer(st, { type: "addAnchor", anchor: { type: "Park", lon: 1, lat: 1, allowedMinutes: 5 } })).toBe(st);
    expect(boardReducer(st, { type: "addHome", home: { lon: 1, lat: 1 } })).toBe(st);
    for (let i = 0; i < 10; i++) {
      st = boardReducer(st, { type: "removeAnchor", id: st.board.anchors[0].id });
      st = boardReducer(st, { type: "removeHome", id: st.board.homes[0].id });
    }
    expect(st.board.anchors).toHaveLength(LIMITS.minAnchors);
    expect(st.board.homes).toHaveLength(LIMITS.minHomes);
    expect(boardReducer(st, { type: "removeAnchor", id: st.board.anchors[0].id })).toBe(st);
    expect(boardReducer(st, { type: "removeHome", id: st.board.homes[0].id })).toBe(st);
  });
});
