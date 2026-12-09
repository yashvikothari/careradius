import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Board } from "../engine/types";
import { decodeBoard, encodeBoard, isDecodeError } from "./board-codec";

// Feature: care-radius-resilience-engine, Property 22: Saved board round trip and field whitelist
// **Validates: Requirements 7.4, 15.9, 20.9**

const noNegZero = (n: number) => (Object.is(n, -0) ? 0 : n);
const arbLon = fc.double({ min: -180, max: 180, noNaN: true }).map(noNegZero);
const arbLat = fc.double({ min: -90, max: 90, noNaN: true }).map(noNegZero);
const arbLabel = fc.option(fc.string({ maxLength: 40 }), { nil: undefined });
const arbName = fc
  .string({ minLength: 1, maxLength: 80 })
  .filter((s) => s.trim().length > 0 && Array.from(s).length <= 80);

const arbBoard: fc.Arbitrary<Board> = fc.record({
  anchors: fc.array(
    fc.record(
      {
        id: fc.string({ minLength: 1, maxLength: 8 }),
        type: fc.constantFrom("Caregiver", "Hospital", "Office", "Park" as const),
        label: arbLabel,
        lon: arbLon,
        lat: arbLat,
        allowedMinutes: fc.integer({ min: 1, max: 30 }),
      },
      { requiredKeys: ["id", "type", "lon", "lat", "allowedMinutes"] },
    ),
    { minLength: 1, maxLength: 5 },
  ),
  homes: fc.array(
    fc.record(
      { id: fc.string({ minLength: 1, maxLength: 8 }), label: arbLabel, lon: arbLon, lat: arbLat },
      { requiredKeys: ["id", "lon", "lat"] },
    ),
    { minLength: 1, maxLength: 3 },
  ),
}) as fc.Arbitrary<Board>;

const stripIds = (b: Board) => ({
  anchors: b.anchors.map(({ id: _id, ...rest }) => rest),
  homes: b.homes.map(({ id: _id, ...rest }) => rest),
});

const clean = <T extends object>(o: T): T =>
  JSON.parse(JSON.stringify(o)) as T; // drops undefined-valued keys

describe("Property 22: Saved board round trip and field whitelist", () => {
  it("decode(encode(board)) equals the board ignoring ids", () => {
    fc.assert(
      fc.property(arbBoard, arbName, (board, name) => {
        const decoded = decodeBoard(encodeBoard(board, name));
        expect(isDecodeError(decoded)).toBe(false);
        if (isDecodeError(decoded)) return;
        expect(clean(stripIds(decoded))).toEqual(clean(stripIds(board)));
      }),
      { numRuns: 100 },
    );
  });

  it("encoded output has only whitelisted keys even with extra input fields", () => {
    fc.assert(
      fc.property(arbBoard, arbName, fc.string(), (board, name, junk) => {
        const dirty = {
          ...board,
          provider: { raw: junk },
          anchors: board.anchors.map((a) => ({ ...a, provider: junk, polygons: [[1]], minutes: 3 })),
          homes: board.homes.map((h) => ({ ...h, provider: junk, routeSummary: { d: 1 } })),
        } as unknown as Board;
        const enc = encodeBoard(dirty, name);
        expect(Object.keys(enc).sort()).toEqual(["anchors", "homes", "name", "version"]);
        expect(enc.version).toBe(1);
        const aKeys = ["allowedMinutes", "label", "lat", "lon", "type"];
        const hKeys = ["label", "lat", "lon"];
        for (const a of enc.anchors) {
          expect(Object.keys(a).every((k) => aKeys.includes(k))).toBe(true);
        }
        for (const h of enc.homes) {
          expect(Object.keys(h).every((k) => hKeys.includes(k))).toBe(true);
        }
        expect(JSON.stringify(enc)).not.toContain("provider");
      }),
      { numRuns: 100 },
    );
  });

  it("tampered input returns a decode error", () => {
    const tamper: fc.Arbitrary<(o: Record<string, any>) => void> = fc.constantFrom(
      (o: Record<string, any>) => { o.extra = 1; },
      (o: Record<string, any>) => { o.version = 2; },
      (o: Record<string, any>) => { o.name = ""; },
      (o: Record<string, any>) => { o.anchors = []; },
      (o: Record<string, any>) => { o.homes = "x"; },
      (o: Record<string, any>) => { o.anchors[0].lon = 181; },
      (o: Record<string, any>) => { o.anchors[0].allowedMinutes = 31; },
      (o: Record<string, any>) => { o.anchors[0].type = "Mall"; },
      (o: Record<string, any>) => { o.anchors[0].provider = "x"; },
      (o: Record<string, any>) => { o.homes[0].lat = -91; },
    );
    fc.assert(
      fc.property(arbBoard, arbName, tamper, (board, name, mutate) => {
        const obj = JSON.parse(JSON.stringify(encodeBoard(board, name))) as Record<string, any>;
        mutate(obj);
        const result = decodeBoard(obj);
        expect(isDecodeError(result)).toBe(true);
      }),
      { numRuns: 100 },
    );
    for (const bad of [null, 5, "x", [], undefined]) {
      expect(isDecodeError(decodeBoard(bad))).toBe(true);
    }
  });
});
