import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Status } from "../../engine/types";
import { STATUS_LABEL } from "./copy";

const STATUSES: Status[] = ["Resilient", "Fragile", "Outside_Limits"];

describe("Feature: careradius-ux-redesign, Property 1: Status label mapping is total and distinct", () => {
  it("maps every status to a non-empty label and no two statuses share a label", () => {
    // **Validates: Requirements 1.7**
    fc.assert(
      fc.property(fc.constantFrom(...STATUSES), fc.constantFrom(...STATUSES), (a, b) => {
        expect(typeof STATUS_LABEL[a]).toBe("string");
        expect(STATUS_LABEL[a].trim().length).toBeGreaterThan(0);
        if (a !== b) expect(STATUS_LABEL[a]).not.toBe(STATUS_LABEL[b]);
      }),
      { numRuns: 100 },
    );
  });

  it("uses the required plain-English labels", () => {
    expect(STATUS_LABEL).toEqual({
      Resilient: "Safe (Backup ready)",
      Fragile: "At Risk (Only 1 helper left)",
      Outside_Limits: "Too Far (Over time limit)",
    });
  });
});
