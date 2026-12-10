import { describe, expect, it } from "vitest";
import { SAMPLE_BOARD } from "../sample/sample-board";
import { boardCenter, distanceTag, haversineKm, isValidViewbox, paddedBoardViewbox } from "./geo";
import { customLabel } from "./state";

describe("geo helpers", () => {
  it("measures great-circle distance in km", () => {
    // Ahmedabad to Vadodara is roughly 100 km in a straight line.
    const km = haversineKm({ lon: 72.5714, lat: 23.0225 }, { lon: 73.1812, lat: 22.3072 });
    expect(km).toBeGreaterThan(95);
    expect(km).toBeLessThan(105);
    expect(haversineKm({ lon: 10, lat: 10 }, { lon: 10, lat: 10 })).toBe(0);
  });

  it("formats a compact distance tag", () => {
    const T = String.fromCharCode(126);
    expect(distanceTag(0.4)).toBe("<1 km from board");
    expect(distanceTag(4.3)).toBe(`${T}4 km from board`);
    expect(distanceTag(108.2)).toBe(`${T}108 km from board`);
    expect(distanceTag(1234.6)).toBe(`${T}1,235 km from board`);
    expect(distanceTag(Number.NaN)).toBe("");
  });

  it("pads the board area for the search viewbox and clamps it to valid ranges", () => {
    const vb = paddedBoardViewbox(SAMPLE_BOARD)!;
    expect(isValidViewbox(vb)).toBe(true);
    const lons = [...SAMPLE_BOARD.anchors, ...SAMPLE_BOARD.homes].map((p) => p.lon);
    expect(vb[0]).toBeCloseTo(Math.min(...lons) - 0.25, 6);
    expect(vb[2]).toBeCloseTo(Math.max(...lons) + 0.25, 6);
    expect(paddedBoardViewbox({ anchors: [], homes: [] })).toBeNull();
    expect(paddedBoardViewbox({ anchors: [], homes: [{ id: "h", lon: 179.9, lat: 89.9 }] })).toEqual([179.65, 89.65, 180, 90]);
    expect(boardCenter({ anchors: [], homes: [] })).toBeNull();
  });

  it("rejects malformed viewboxes", () => {
    expect(isValidViewbox([1, 2, 3])).toBe(false);
    expect(isValidViewbox([0, 0, 0, 1])).toBe(false);
    expect(isValidViewbox([0, 0, 200, 1])).toBe(false);
    expect(isValidViewbox([0, 0, 1, Number.NaN])).toBe(false);
  });

  it("names map-placed pins Custom Home N / Custom Helper N, never blank", () => {
    expect(customLabel([], "Custom Home")).toBe("Custom Home 1");
    expect(customLabel(["Bopal", undefined, "Custom Home 1"], "Custom Home")).toBe("Custom Home 2");
    expect(customLabel(["custom helper 1", "Custom Helper 2"], "Custom Helper")).toBe("Custom Helper 3");
  });
});
