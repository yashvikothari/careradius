import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { classifyBoard } from "../engine/classify";
import type { Anchor, AnchorType, Board, Home, MinutesMatrix } from "../engine/types";
import { averageLine, minutesForSavedBoard, perHomeLines, reuseMinutes, summarizeBoard } from "./compare";
import { SAMPLE_BOARD, SAMPLE_MINUTES } from "../sample/sample-board";

const TYPES: AnchorType[] = ["Caregiver", "Hospital", "Office", "Park"];

const anchorArb = (i: number): fc.Arbitrary<Anchor> =>
  fc.record({
    id: fc.constant(`A${i}`),
    type: fc.constantFrom(...TYPES),
    lon: fc.double({ min: 72, max: 73, noNaN: true }),
    lat: fc.double({ min: 22, max: 24, noNaN: true }),
    allowedMinutes: fc.integer({ min: 1, max: 60 }),
  });
const homeArb = (i: number): fc.Arbitrary<Home> =>
  fc.record({
    id: fc.constant(`H${i}`),
    label: fc.option(fc.string({ minLength: 1, maxLength: 12 }), { nil: undefined }),
    lon: fc.double({ min: 72, max: 73, noNaN: true }),
    lat: fc.double({ min: 22, max: 24, noNaN: true }),
  });

const scenarioArb = fc
  .tuple(fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 5 }))
  .chain(([na, nh]) =>
    fc.record({
      board: fc.record({
        anchors: fc.tuple(...Array.from({ length: na }, (_, i) => anchorArb(i))),
        homes: fc.tuple(...Array.from({ length: nh }, (_, i) => homeArb(i))),
      }) as fc.Arbitrary<Board>,
      values: fc.array(fc.option(fc.integer({ min: 0, max: 90 }), { nil: null }), {
        minLength: na * nh,
        maxLength: na * nh,
      }),
      buffer: fc.integer({ min: 0, max: 20 }),
    }),
  )
  .map(({ board, values, buffer }) => {
    const minutes: MinutesMatrix = {};
    board.homes.forEach((h, hi) => {
      minutes[h.id] = {};
      board.anchors.forEach((a, ai) => {
        minutes[h.id][a.id] = values[hi * board.anchors.length + ai];
      });
    });
    return { board, minutes, buffer };
  });

describe("Compare properties", () => {
  it("Feature: careradius-ux-redesign, Property 11: Comparison counts are consistent", () => {
    // **Validates: Requirements 6.3, 6.5, 6.6**
    fc.assert(
      fc.property(scenarioArb, ({ board, minutes, buffer }) => {
        const s = summarizeBoard(board, minutes, buffer);
        expect(s.counts).not.toBeNull();
        const c = s.counts!;
        expect(c.safe + c.atRisk + c.tooFar).toBe(s.homes);
        expect(s.homes).toBe(board.homes.length);
        expect(s.helpers).toBe(board.anchors.length);
        expect(s.maxMinutes).toEqual(board.anchors.map((a) => a.allowedMinutes));
        const results = Object.values(classifyBoard(board, minutes, buffer));
        expect(c.safe).toBe(results.filter((r) => r.status === "Resilient").length);
        expect(c.atRisk).toBe(results.filter((r) => r.status === "Fragile").length);
        expect(c.tooFar).toBe(results.filter((r) => r.status === "Outside_Limits").length);
        expect(s.basis).toBe("sample");

        const none = summarizeBoard(board, null, buffer);
        expect(none.counts).toBeNull();
        expect(none.basis).toBe("none");
        expect(none.homes).toBe(s.homes);
        expect(none.helpers).toBe(s.helpers);
      }),
      { numRuns: 100 },
    );
  });

  it("Feature: careradius-ux-redesign, Property 12: Compare does not change the active Board", () => {
    // **Validates: Requirements 6.7, 6.9**
    fc.assert(
      fc.property(scenarioArb, ({ board, minutes, buffer }) => {
        const boardBefore = structuredClone(board);
        const minutesBefore = structuredClone(minutes);
        const first = summarizeBoard(board, minutes, buffer, "live");
        const second = summarizeBoard(board, minutes, buffer, "live");
        expect(second).toEqual(first);
        expect(board).toEqual(boardBefore);
        expect(minutes).toEqual(minutesBefore);
        expect(first.basis).toBe("live");
        // A saved-board lookup never mutates the board or the shared sample data.
        minutesForSavedBoard(board);
        expect(board).toEqual(boardBefore);
      }),
      { numRuns: 100 },
    );
  });

  it("minutesForSavedBoard returns the sample minutes only for sample places", () => {
    expect(minutesForSavedBoard(SAMPLE_BOARD)).toEqual(SAMPLE_MINUTES);
    const moved: Board = { ...SAMPLE_BOARD, homes: [{ ...SAMPLE_BOARD.homes[0], lon: 1 }] };
    expect(minutesForSavedBoard(moved)).toBeNull();
  });
});

describe("minutesForSavedBoard after a save and reload", () => {
  it("matches sample places by rounded coordinates, not ids", () => {
    // A reloaded board gets new client ids, and coordinates may come back with float noise.
    const reloaded = {
      anchors: SAMPLE_BOARD.anchors.map((a, i) => ({ ...a, id: `a${i + 1}`, lon: a.lon + 1e-7 })),
      homes: SAMPLE_BOARD.homes.map((h, i) => ({ ...h, id: `h${i + 1}`, lat: h.lat - 1e-7 })),
    };
    const m = minutesForSavedBoard(reloaded);
    expect(m).not.toBeNull();
    SAMPLE_BOARD.homes.forEach((h, hi) =>
      SAMPLE_BOARD.anchors.forEach((a, ai) => {
        expect(m![`h${hi + 1}`][`a${ai + 1}`]).toBe(SAMPLE_MINUTES[h.id][a.id]);
      }),
    );
  });

  it("returns null when any place is not a sample place", () => {
    const one = { ...SAMPLE_BOARD, homes: [{ id: "h9", label: "Elsewhere", lon: 72.6, lat: 23.2 }] };
    expect(minutesForSavedBoard(one)).toBeNull();
  });
});

describe("drive time comparison", () => {
  it("formats the overall average difference", () => {
    expect(averageLine(9, 12)).toBe("Average drive time: Current 9 min vs Saved 12 min (Current is 3 min faster)");
    expect(averageLine(14, 10)).toBe("Average drive time: Current 14 min vs Saved 10 min (Saved is 4 min faster)");
    expect(averageLine(9, 9)).toBe("Same average drive time: 9 min");
    expect(averageLine(null, 9)).toBe("Average drive time: Current no helper on time vs Saved 9 min");
  });

  it("per-home fastest times and the average match the engine's numbers", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10 }), (buffer) => {
        const s = summarizeBoard(SAMPLE_BOARD, SAMPLE_MINUTES, buffer);
        const r = classifyBoard(SAMPLE_BOARD, SAMPLE_MINUTES, buffer);
        expect(s.drive!.homes).toHaveLength(SAMPLE_BOARD.homes.length);
        const onTime: number[] = [];
        for (const h of s.drive!.homes) {
          const est = r[h.id].baseline.map((c) => c.estimated).filter((m): m is number => m !== null);
          expect(h.fastest).toBe(Math.min(...est));
          expect(h.status).toBe(r[h.id].status);
          for (const c of r[h.id].baseline) if (c.pass && c.estimated !== null) onTime.push(c.estimated);
        }
        expect(s.drive!.average).toBe(onTime.length ? Math.round(onTime.reduce((a, b) => a + b, 0) / onTime.length) : null);
      }),
      { numRuns: 100 },
    );
    expect(summarizeBoard(SAMPLE_BOARD, null, 0).drive).toBeNull();
  });

  it("matches homes by name or rounded coordinates for per-home lines", () => {
    const a = summarizeBoard(SAMPLE_BOARD, SAMPLE_MINUTES, 0).drive!;
    const renamed = { ...a, homes: a.homes.map((h, i) => (i === 0 ? { ...h, name: "Renamed" } : h)) };
    const lines = perHomeLines(a, renamed);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^Prahlad Nagar: Current Safe \(fastest \d+ min\) vs Saved Safe \(fastest \d+ min\)$/);
    const moved = { ...a, homes: [{ ...a.homes[0], name: "Elsewhere", lon: 0, lat: 0 }] };
    expect(perHomeLines(a, moved)).toEqual([]);
  });
});

describe("reuseMinutes", () => {
  const copy = (b: Board): Board => ({
    anchors: b.anchors.map((a, i) => ({ ...a, id: `x${i}`, allowedMinutes: 25 })),
    homes: b.homes.map((h, i) => ({ ...h, id: `y${i}` })),
  });
  it("re-keys minutes for the same places, even with different limits", () => {
    const m = reuseMinutes(SAMPLE_BOARD, SAMPLE_MINUTES, copy(SAMPLE_BOARD))!;
    expect(m.y1.x0).toBe(SAMPLE_MINUTES["home-bopal"].C1);
  });
  it("refuses when a place or helper type differs", () => {
    const moved = copy(SAMPLE_BOARD);
    moved.homes[0] = { ...moved.homes[0], lon: moved.homes[0].lon + 0.01 };
    expect(reuseMinutes(SAMPLE_BOARD, SAMPLE_MINUTES, moved)).toBeNull();
    const retyped = copy(SAMPLE_BOARD);
    retyped.anchors[0] = { ...retyped.anchors[0], type: "Office" };
    expect(reuseMinutes(SAMPLE_BOARD, SAMPLE_MINUTES, retyped)).toBeNull();
  });
});
