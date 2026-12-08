import { describe, it, expect } from "vitest";
import { classifyBoard } from "../engine/classify";
import { SAMPLE_BOARD, SAMPLE_MINUTES } from "./sample-board";

const PN = "home-prahlad-nagar";
const BO = "home-bopal";
const CH = "home-chandkheda";

const run = (buffer: number) => classifyBoard(SAMPLE_BOARD, SAMPLE_MINUTES, buffer);
const margin = (homeId: string, anchorId: string, buffer = 0) =>
  run(buffer)[homeId].baseline.find((c) => c.anchorId === anchorId)?.careMargin;

describe("Sample_Board at buffer 0", () => {
  it("classifies Prahlad Nagar as Resilient with no hint", () => {
    const r = run(0)[PN];
    expect(r.status).toBe("Resilient");
    expect(r.fragileAnchorIds).toEqual([]);
    expect(r.hint).toBeNull();
  });

  it("classifies Bopal as Fragile with fragile anchors C2 and H1", () => {
    const r = run(0)[BO];
    expect(r.status).toBe("Fragile");
    expect([...r.fragileAnchorIds].sort()).toEqual(["C2", "H1"]);
  });

  it("classifies Chandkheda as Outside_Limits with a single +6 Office relax hint", () => {
    const r = run(0)[CH];
    expect(r.status).toBe("Outside_Limits");
    expect(r.hint).toEqual({ kind: "relax", increases: [{ anchorId: "O", byMinutes: 6 }] });
    const office = SAMPLE_BOARD.anchors.find((a) => a.id === "O")!;
    expect(office.label).toBe("Office (Ashram Road)");
    expect(`Increase ${office.label} limit by 6 min`).toBe("Increase Office (Ashram Road) limit by 6 min");
    expect(office.allowedMinutes + 6).toBeLessThanOrEqual(30);
  });

  it("leaves Caregiver and Hospital allowed minutes unchanged", () => {
    for (const a of SAMPLE_BOARD.anchors) {
      if (a.type === "Caregiver") expect(a.allowedMinutes).toBe(20);
      if (a.type === "Hospital") expect(a.allowedMinutes).toBe(15);
    }
  });

  it("matches the design table Care_Margin values", () => {
    const expected: Record<string, Record<string, number>> = {
      [PN]: { C1: 6, C2: 3, H1: 4, H2: 7, O: 5 },
      [BO]: { C1: -6, C2: 8, H1: 2, H2: -7, O: 6 },
      [CH]: { C1: 8, C2: -4, H1: 5, H2: -2, O: -6 },
    };
    for (const [home, row] of Object.entries(expected)) {
      for (const [anchor, m] of Object.entries(row)) {
        expect(margin(home, anchor), `${home}/${anchor}`).toBe(m);
      }
    }
  });
});

describe("Sample_Board delay slider", () => {
  it("Prahlad Nagar: Resilient 0-3, Fragile 4-5, Outside_Limits at 6 with Office +1", () => {
    for (const b of [0, 1, 2, 3]) expect(run(b)[PN].status, `buffer ${b}`).toBe("Resilient");
    for (const b of [4, 5]) expect(run(b)[PN].status, `buffer ${b}`).toBe("Fragile");
    const r = run(6)[PN];
    expect(r.status).toBe("Outside_Limits");
    expect(r.hint).toEqual({ kind: "relax", increases: [{ anchorId: "O", byMinutes: 1 }] });
  });

  it("Bopal: Fragile 0-2, Outside_Limits with critical-fails from 3", () => {
    for (const b of [0, 1, 2]) expect(run(b)[BO].status, `buffer ${b}`).toBe("Fragile");
    for (const b of [3, 4, 5, 6, 7, 8, 9, 10]) {
      const r = run(b)[BO];
      expect(r.status, `buffer ${b}`).toBe("Outside_Limits");
      expect(r.hint, `buffer ${b}`).toEqual({ kind: "critical-fails" });
    }
  });

  it("Chandkheda: Office +9 at 3, +10 at 4, exceeds-limit at 5, critical-fails at 6", () => {
    expect(run(3)[CH].hint).toEqual({ kind: "relax", increases: [{ anchorId: "O", byMinutes: 9 }] });
    expect(run(4)[CH].hint).toEqual({ kind: "relax", increases: [{ anchorId: "O", byMinutes: 10 }] });
    expect(run(5)[CH].hint).toEqual({ kind: "exceeds-limit", anchorId: "O" });
    expect(run(6)[CH].hint).toEqual({ kind: "critical-fails" });
  });
});

describe("Sample_Board failover toggles", () => {
  it("offers toggles for C1, C2, H1, H2 and none for the Office", () => {
    const toggles = SAMPLE_BOARD.anchors.filter((a) => a.type === "Caregiver" || a.type === "Hospital");
    expect(toggles.map((a) => a.id)).toEqual(["C1", "C2", "H1", "H2"]);
    expect(toggles.some((a) => a.type === "Office")).toBe(false);
    // Engine scenarios agree: one per toggle, none for the Office.
    expect(run(0)[PN].scenarios.map((s) => s.disabledAnchorId)).toEqual(["C1", "C2", "H1", "H2"]);
  });
});
