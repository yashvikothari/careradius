import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { ruleMessage, validateBoardRequest, type RuleCode } from "./board-schema";

const RULES: RuleCode[] = [
  "ANCHOR_COUNT",
  "HOME_COUNT",
  "ALLOWED_MINUTES",
  "COORDINATE",
  "ANCHOR_TYPE",
  "LABEL_LENGTH",
  "UNKNOWN_FIELD",
  "BODY_TOO_LARGE",
  "MALFORMED",
];

// Distinctive label: a rare prefix plus random letters, so it cannot occur in fixed text.
const labelArb = fc
  .stringMatching(/^[a-z]{6,12}$/)
  .map((s) => `qzx${s}`);
const longLabelArb = labelArb.map((s) => s + "k".repeat(41));
// Out-of-range coordinate with a long distinctive digit string.
const badCoordArb = fc
  .tuple(fc.integer({ min: 1000, max: 99999 }), fc.integer({ min: 1000, max: 99999 }))
  .map(([a, b]) => Number(`${a}.${b}`));
const goodAnchor = (label: string) => ({
  type: "Hospital",
  label,
  lon: 10,
  lat: 10,
  allowedMinutes: 10,
});

type Case = { input: unknown; secrets: string[] };

const caseArb: fc.Arbitrary<Case> = fc.oneof(
  // bad coordinate carrying a label
  fc.tuple(labelArb, badCoordArb, badCoordArb).map(([label, lon, lat]) => ({
    input: {
      anchors: [{ type: "Park", label, lon, lat, allowedMinutes: 10 }],
      homes: [{ lon: 1, lat: 1 }],
    },
    secrets: [label, String(lon), String(lat)],
  })),
  // too-long label
  longLabelArb.map((label) => ({
    input: { anchors: [goodAnchor(label)], homes: [{ lon: 1, lat: 1 }] },
    secrets: [label],
  })),
  // bad anchor type value
  fc.tuple(labelArb, labelArb).map(([label, type]) => ({
    input: {
      anchors: [{ ...goodAnchor(label), type }],
      homes: [{ lon: 1, lat: 1 }],
    },
    secrets: [label, type],
  })),
  // bad minutes
  fc.tuple(labelArb, fc.integer({ min: 100000, max: 999999 })).map(([label, m]) => ({
    input: {
      anchors: [{ ...goodAnchor(label), allowedMinutes: m }],
      homes: [{ lon: 1, lat: 1 }],
    },
    secrets: [label, String(m)],
  })),
  // unknown field name and value
  fc.tuple(labelArb, labelArb).map(([key, value]) => ({
    input: {
      anchors: [{ ...goodAnchor(value), [key]: value }],
      homes: [{ lon: 1, lat: 1 }],
    },
    secrets: [key, value],
  })),
  // too many homes, with distinctive labels and coordinates
  fc.tuple(labelArb, badCoordArb).map(([label, c]) => ({
    input: {
      anchors: [goodAnchor(label)],
      homes: Array.from({ length: 4 }, () => ({ label, lon: c, lat: c })),
    },
    secrets: [label, String(c)],
  })),
);

describe("Property 15: Rejection messages never echo input", () => {
  // Feature: care-radius-resilience-engine, Property 15: Rejection messages never echo input
  // **Validates: Requirements 11.8**
  it("rule messages and failure results never contain input labels or coordinates", () => {
    fc.assert(
      fc.property(caseArb, ({ input, secrets }) => {
        for (const wire of [input, JSON.stringify(input)]) {
          const result = validateBoardRequest(wire);
          expect(result.ok).toBe(false);
          if (result.ok) return;
          const message = ruleMessage(result.rule);
          const whole = JSON.stringify(result) + message;
          for (const s of secrets) {
            expect(message).not.toContain(s);
            expect(whole).not.toContain(s);
          }
        }
      }),
      { numRuns: 200 },
    );
  });

  // Feature: care-radius-resilience-engine, Property 15: Rejection messages never echo input
  it("every RuleCode message is a fixed, distinct, non-empty string", () => {
    fc.assert(
      fc.property(fc.constantFrom(...RULES), (rule) => {
        const m = ruleMessage(rule);
        expect(m.length).toBeGreaterThan(0);
        expect(ruleMessage(rule)).toBe(m);
        expect(RULES.filter((r) => ruleMessage(r) === m)).toEqual([rule]);
      }),
      { numRuns: 100 },
    );
  });
});
