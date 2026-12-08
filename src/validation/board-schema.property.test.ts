import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateBoardRequest, type RuleCode } from "./board-schema";

const NUM_RUNS = 200;
const bytes = (s: string): number => new TextEncoder().encode(s).length;

const arbLabel = fc.option(
  fc.string({ unit: "grapheme-ascii", maxLength: 40 }),
  { nil: undefined },
);
// Code-point labels: astral characters have UTF-16 length 2 but count as one code point.
const arbCodePointLabel = fc
  .array(fc.constantFrom("a", "é", "😀", "🏥", "家"), { minLength: 0, maxLength: 40 })
  .map((a) => a.join(""));
const arbLon = fc.double({ min: -180, max: 180, noNaN: true });
const arbLat = fc.double({ min: -90, max: 90, noNaN: true });
const arbType = fc.constantFrom("Caregiver", "Hospital", "Office", "Park");

type Rec = Record<string, unknown>;

const arbAnchor: fc.Arbitrary<Rec> = fc
  .record({
    type: arbType,
    label: fc.oneof(arbLabel, arbCodePointLabel),
    lon: arbLon,
    lat: arbLat,
    allowedMinutes: fc.integer({ min: 1, max: 30 }),
  })
  .map((a) => (a.label === undefined ? { ...a, label: undefined } : a));
const arbHome: fc.Arbitrary<Rec> = fc.record({
  label: fc.oneof(arbLabel, arbCodePointLabel),
  lon: arbLon,
  lat: arbLat,
});

const arbValidBoard = fc.record({
  anchors: fc.array(arbAnchor, { minLength: 1, maxLength: 5 }),
  homes: fc.array(arbHome, { minLength: 1, maxLength: 3 }),
});

type Board = { anchors: Rec[]; homes: Rec[] };

interface Violation {
  rule: RuleCode;
  apply: (b: Board, pick: number) => Board | string;
}

const badMinutes = fc.constantFrom(0, -1, 31, 100, 2.5, 0.5, NaN, Infinity, -Infinity);
const badCoord = fc.constantFrom(180.0001, -180.0001, 1000, NaN, Infinity, -Infinity);

function withAnchor(b: Board, i: number, patch: Rec): Board {
  const anchors = b.anchors.map((a, j) => (j === i % b.anchors.length ? { ...a, ...patch } : a));
  return { ...b, anchors };
}
function withHome(b: Board, i: number, patch: Rec): Board {
  const homes = b.homes.map((h, j) => (j === i % b.homes.length ? { ...h, ...patch } : h));
  return { ...b, homes };
}

const arbViolation: fc.Arbitrary<{ v: Violation; pick: number; extra: number }> = fc.record({
  v: fc.constantFrom<Violation>(
    {
      rule: "ANCHOR_COUNT",
      apply: (b, p) => ({
        ...b,
        anchors: p % 2 === 0 ? [] : Array.from({ length: 6 + (p % 5) }, (_, i) => b.anchors[i % b.anchors.length]),
      }),
    },
    {
      rule: "HOME_COUNT",
      apply: (b, p) => ({
        ...b,
        homes: p % 2 === 0 ? [] : Array.from({ length: 4 + (p % 5) }, (_, i) => b.homes[i % b.homes.length]),
      }),
    },
    { rule: "ALLOWED_MINUTES", apply: (b, p) => withAnchor(b, p, { allowedMinutes: [0, -1, 31, 100, 2.5, 0.5, NaN, Infinity][p % 8] }) },
    { rule: "COORDINATE", apply: (b, p) => withAnchor(b, p, { lon: [180.0001, -181, 1000, NaN, Infinity][p % 5] }) },
    { rule: "COORDINATE", apply: (b, p) => withAnchor(b, p, { lat: [90.0001, -91, 1000, NaN, -Infinity][p % 5] }) },
    { rule: "COORDINATE", apply: (b, p) => withHome(b, p, { lon: [180.5, -200, NaN, Infinity][p % 4] }) },
    { rule: "COORDINATE", apply: (b, p) => withHome(b, p, { lat: [91, -90.5, NaN, -Infinity][p % 4] }) },
    { rule: "ANCHOR_TYPE", apply: (b, p) => withAnchor(b, p, { type: ["caregiver", "Home", "", "Pharmacy", "OFFICE"][p % 5] }) },
    { rule: "LABEL_LENGTH", apply: (b, p) => withAnchor(b, p, { label: "😀".repeat(41 + (p % 20)) }) },
    { rule: "LABEL_LENGTH", apply: (b, p) => withHome(b, p, { label: "a".repeat(41 + (p % 20)) }) },
    { rule: "UNKNOWN_FIELD", apply: (b, p) => withAnchor(b, p, { extra: 1 }) },
    { rule: "UNKNOWN_FIELD", apply: (b, p) => withHome(b, p, { id: "x" }) },
    { rule: "UNKNOWN_FIELD", apply: (b) => ({ ...b, extra: [] }) as Board },
    {
      rule: "BODY_TOO_LARGE",
      apply: (b, p) => JSON.stringify(b) + " ".repeat(65537 - bytes(JSON.stringify(b)) + (p % 50)),
    },
  ),
  pick: fc.nat({ max: 1000 }),
  extra: fc.nat(),
});

// Remove undefined-valued label keys the way JSON would, so string and object inputs agree.
const clean = (b: Board): Board => JSON.parse(JSON.stringify(b)) as Board;

describe("validateBoardRequest properties", () => {
  // Feature: care-radius-resilience-engine, Property 14: Validation accepts a request if and only if it meets every limit
  // **Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 20.8**
  it("accepts every board that meets all limits (object and JSON string input)", () => {
    fc.assert(
      fc.property(arbValidBoard, fc.boolean(), (board, asString) => {
        const b = clean(board as Board);
        const r = validateBoardRequest(asString ? JSON.stringify(b) : b);
        expect(r.ok).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: care-radius-resilience-engine, Property 14: Validation accepts a request if and only if it meets every limit
  // **Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 20.8**
  it("rejects a board violating exactly one limit with the matching rule code", () => {
    fc.assert(
      fc.property(arbValidBoard, arbViolation, fc.boolean(), (board, { v, pick }, asString) => {
        const out = v.apply(clean(board as Board), pick);
        const input = typeof out === "string" ? out : asString ? JSON.stringify(out) : out;
        const r = validateBoardRequest(input);
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.rule).toBe(v.rule);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: care-radius-resilience-engine, Property 14: Validation accepts a request if and only if it meets every limit
  // **Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 20.8**
  it("rejects a board violating several limits at once", () => {
    fc.assert(
      fc.property(
        arbValidBoard,
        fc.array(arbViolation, { minLength: 2, maxLength: 4 }),
        (board, vs) => {
          let cur: Board | string = clean(board as Board);
          for (const { v, pick } of vs) {
            if (typeof cur === "string") break;
            cur = v.apply(cur, pick);
          }
          const input = typeof cur === "string" ? cur : cur;
          expect(validateBoardRequest(input).ok).toBe(false);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: care-radius-resilience-engine, Property 14: Validation accepts a request if and only if it meets every limit
  // **Validates: Requirements 11.1, 11.7, 20.8**
  it("applies the body limit at exactly 65536 bytes", () => {
    fc.assert(
      fc.property(arbValidBoard, (board) => {
        const base = JSON.stringify(clean(board as Board));
        const atLimit = base + " ".repeat(65536 - bytes(base));
        expect(validateBoardRequest(atLimit).ok).toBe(true);
        const r = validateBoardRequest(atLimit + " ");
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.rule).toBe("BODY_TOO_LARGE");
      }),
      { numRuns: 100 },
    );
  });
});

void badMinutes;
void badCoord;
