import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { classifyBoard } from "../engine/classify";
import type { Anchor, AnchorType, Board, Home, MinutesMatrix } from "../engine/types";
import { minutesForSavedBoard, summarizeBoard } from "./compare";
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
    expect(minutesForSavedBoard(SAMPLE_BOARD)).toBe(SAMPLE_MINUTES);
    const moved: Board = { ...SAMPLE_BOARD, homes: [{ ...SAMPLE_BOARD.homes[0], lon: 1 }] };
    expect(minutesForSavedBoard(moved)).toBeNull();
  });
});
