// Feature: care-radius-resilience-engine, Property 12: Overlap is contained in every enabled isoline and grows when anchors are removed
// **Validates: Requirements 5.4, 5.6**
import { area, featureCollection, intersect, polygon, union } from "@turf/turf";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { overlapPolygon } from "./overlap";

type Ring = number[][];

// Vertices on a circle taken in angular order always form a convex polygon.
const arbConvexRing: fc.Arbitrary<Ring> = fc
  .record({
    cx: fc.double({ min: 72.4, max: 72.6, noNaN: true }),
    cy: fc.double({ min: 22.9, max: 23.1, noNaN: true }),
    r: fc.double({ min: 0.02, max: 0.08, noNaN: true }),
    weights: fc.array(fc.integer({ min: 10, max: 100 }), { minLength: 3, maxLength: 8 }),
  })
  .map(({ cx, cy, r, weights }) => {
    const total = weights.reduce((a, b) => a + b, 0);
    let acc = 0;
    const ring: Ring = weights.map((w) => {
      const angle = (2 * Math.PI * acc) / total;
      acc += w;
      return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
    });
    ring.push([...ring[0]]);
    return ring;
  });

// One anchor = one or two convex polygons (its isoline).
const arbAnchorPolys = fc.array(arbConvexRing.map((ring) => [ring]), { minLength: 1, maxLength: 2 });

const arbScenario = fc
  .array(arbAnchorPolys, { minLength: 2, maxLength: 4 })
  .chain((anchors) =>
    fc.record({
      anchors: fc.constant(anchors),
      // Non-empty strict-or-equal subset of anchor indexes to keep enabled.
      keep: fc.subarray(anchors.map((_, i) => i), { minLength: 1 }),
    }),
  );

const areaOf = (f: Parameters<typeof area>[0] | null) => (f ? area(f) : 0);
// Square metres. Polygon clipping snaps coordinates, so allow 0.01% relative error.
const tol = (a: number) => 1e-4 * Math.max(a, 1) + 1;

function anchorArea(polys: number[][][][]) {
  const features = polys.map((rings) => polygon(rings));
  const u = features.length === 1 ? features[0] : union(featureCollection(features));
  return u!;
}

describe("Property 12: overlap containment and monotonic growth", () => {
  it("overlap lies inside every enabled isoline", () => {
    fc.assert(
      fc.property(arbScenario, ({ anchors, keep }) => {
        const map = new Map(anchors.map((p, i) => [`a${i}`, p]));
        const ids = keep.map((i) => `a${i}`);
        const overlap = overlapPolygon(map, ids);
        if (!overlap) return true;
        const oa = areaOf(overlap);
        for (const i of keep) {
          const iso = anchorArea(anchors[i]);
          expect(oa).toBeLessThanOrEqual(areaOf(iso) + tol(oa));
          const inside = intersect(featureCollection([overlap, iso]));
          expect(Math.abs(areaOf(inside) - oa)).toBeLessThanOrEqual(tol(oa));
        }
        return true;
      }),
      { numRuns: 100 },
    );
  });

  it("removing anchors never shrinks the overlap", () => {
    fc.assert(
      fc.property(arbScenario, ({ anchors, keep }) => {
        const map = new Map(anchors.map((p, i) => [`a${i}`, p]));
        const all = anchors.map((_, i) => `a${i}`);
        const subset = keep.map((i) => `a${i}`);
        const full = areaOf(overlapPolygon(map, all));
        const fewer = areaOf(overlapPolygon(map, subset));
        expect(fewer + tol(fewer)).toBeGreaterThanOrEqual(full);
        // Removing one more anchor from the subset also never shrinks it.
        if (subset.length > 1) {
          const fewest = areaOf(overlapPolygon(map, subset.slice(1)));
          expect(fewest + tol(fewest)).toBeGreaterThanOrEqual(fewer);
        }
        return true;
      }),
      { numRuns: 100 },
    );
  });
});
