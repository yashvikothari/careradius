// Lazy-loaded only via dynamic import(); never import this from the guest path.
import { featureCollection, intersect, polygon, union } from "@turf/turf";
import type { Feature, MultiPolygon, Polygon } from "geojson";

type Area = Feature<Polygon | MultiPolygon>;

function unionOfAnchor(polygons: number[][][][]): Area | null {
  const features = polygons
    .filter((rings) => rings.length > 0)
    .map((rings) => polygon(rings));
  if (features.length === 0) return null;
  if (features.length === 1) return features[0];
  return union(featureCollection(features)) as Area | null;
}

/**
 * Intersection of every enabled anchor's isoline area. Returns null when there
 * are no enabled anchors, an enabled anchor has no isoline, or the areas do not overlap.
 */
export function overlapPolygon(
  isolinesByAnchor: Map<string, number[][][][]>,
  enabledAnchorIds: string[],
): Area | null {
  if (enabledAnchorIds.length === 0) return null;
  let result: Area | null = null;
  for (const id of enabledAnchorIds) {
    const polygons = isolinesByAnchor.get(id);
    if (!polygons) return null;
    const area = unionOfAnchor(polygons);
    if (!area) return null;
    if (result === null) {
      result = area;
      continue;
    }
    result = intersect(featureCollection([result, area])) as Area | null;
    if (result === null) return null;
  }
  return result;
}
