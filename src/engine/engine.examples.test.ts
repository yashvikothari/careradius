import { describe, it, expect } from "vitest";
import { classifyHome } from "./classify";
import { evaluateConstraint } from "./constraints";
import type { Anchor, AnchorType, Board } from "./types";

const anchor = (id: string, type: AnchorType, allowedMinutes: number): Anchor => ({
  id,
  type,
  lon: 0,
  lat: 0,
  allowedMinutes,
});
const board = (anchors: Anchor[]): Board => ({ anchors, homes: [{ id: "h", lon: 0, lat: 0 }] });

describe("engine examples", () => {
  // Requirements 8.11, 8.12
  it("disabling the only Caregiver gives no-backup and Fragile", () => {
    const b = board([anchor("c", "Caregiver", 20), anchor("hos", "Hospital", 20)]);
    const r = classifyHome(b, { c: 10, hos: 10 }, 0);
    expect(r.status).toBe("Fragile");
    const s = r.scenarios.find((x) => x.disabledAnchorId === "c")!;
    expect(s.passes).toBe(false);
    expect(s.reason).toBe("no-backup");
    expect(s.failedTypes).toContain("Caregiver");
    expect(r.fragileAnchorIds).toContain("c");
  });

  // Requirement 8.13
  it("Board without Caregiver or Hospital is Resilient with no scenarios when Baseline passes", () => {
    const b = board([anchor("o", "Office", 20), anchor("p", "Park", 20)]);
    const r = classifyHome(b, { o: 10, p: 10 }, 0);
    expect(r.status).toBe("Resilient");
    expect(r.scenarios).toEqual([]);
    expect(r.fragileAnchorIds).toEqual([]);
    expect(r.hint).toBeNull();
  });

  // Requirement 9.2 (same-type alternative)
  it("a group passes when an alternative of the same type passes while a sibling fails", () => {
    const b = board([anchor("c1", "Caregiver", 10), anchor("c2", "Caregiver", 30)]);
    const r = classifyHome(b, { c1: 50, c2: 10 }, 0);
    expect(r.baseline.find((c) => c.anchorId === "c1")!.pass).toBe(false);
    expect(r.status).not.toBe("Outside_Limits");
    // c2 disabled leaves only failing c1, so that scenario fails; c1 disabled leaves c2.
    expect(r.scenarios.find((x) => x.disabledAnchorId === "c1")!.passes).toBe(true);
    expect(r.scenarios.find((x) => x.disabledAnchorId === "c2")!.passes).toBe(false);
    expect(r.status).toBe("Fragile");
  });

  // Requirement 8.x / margin
  it("Care_Margin is negative when estimate exceeds allowed", () => {
    expect(evaluateConstraint(10, 25, 0).careMargin).toBe(-15);
  });

  // Requirements 10.4, 10.7
  it("hint returns the feasible Office (relax) even when another has a smaller increase over the limit", () => {
    const b = board([anchor("oA", "Office", 25), anchor("oB", "Office", 15)]);
    // oA: increase 8 -> 33 > 30 (infeasible); oB: increase 10 -> 25 (feasible)
    const r = classifyHome(b, { oA: 33, oB: 25 }, 0);
    expect(r.status).toBe("Outside_Limits");
    expect(r.hint).toEqual({ kind: "relax", increases: [{ anchorId: "oB", byMinutes: 10 }] });
  });

  it("hint returns exceeds-limit when no Office increase is feasible", () => {
    const b = board([anchor("oA", "Office", 25), anchor("oB", "Office", 28)]);
    const r = classifyHome(b, { oA: 33, oB: 40 }, 0);
    expect(r.status).toBe("Outside_Limits");
    expect(r.hint).toEqual({ kind: "exceeds-limit", anchorId: "oA" });
  });
});
