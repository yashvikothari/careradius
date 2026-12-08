import { CalculateIsolinesCommand, CalculateRouteMatrixCommand } from "@aws-sdk/client-geo-routes";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runRouting, type RoutesSender } from "../../src/server/routing-service";
import type { WireBoard } from "../../src/validation/board-schema";

// Feature: care-radius-resilience-engine, Property 13: Live response contains only the allowed fields
// **Validates: Requirements 4.4**

const coord = fc.record({
  lat: fc.double({ min: 8, max: 30, noNaN: true }),
  lon: fc.double({ min: 68, max: 90, noNaN: true }),
});

const anchorArb = fc.record({
  type: fc.constantFrom("Caregiver", "School", "Clinic"),
  lat: coord.map((c) => c.lat),
  lon: coord.map((c) => c.lon),
  allowedMinutes: fc.integer({ min: 1, max: 120 }),
});

const boardArb = fc.record({
  anchors: fc.array(anchorArb, { minLength: 1, maxLength: 4 }),
  homes: fc.array(coord, { minLength: 1, maxLength: 4 }),
});

const junk = fc.dictionary(
  fc.constantFrom("Distance", "Summary", "PricingBucket", "$metadata", "Legs", "Notices", "Extra"),
  fc.oneof(fc.integer(), fc.string(), fc.constant({ nested: [1, 2] })),
);

const cellArb = fc.oneof(
  fc.constant(null),
  fc.record({ Error: fc.constant("NoRoute") }),
  fc.record({ Duration: fc.double({ min: 0, max: 20000, noNaN: true }), Distance: fc.integer() }),
  junk,
);

const MARKERS = ["Distance", "Summary", "PricingBucket", "$metadata", "Legs", "Notices", "Extra", "Hole"];

describe("Property 13: Live response contains only the allowed fields", () => {
  it("returns only isolines/minutes with whitelisted entries", async () => {
    await fc.assert(
      fc.asyncProperty(
        boardArb,
        fc.array(cellArb, { minLength: 16, maxLength: 16 }),
        junk,
        fc.integer({ min: 0, max: 2 }),
        async (board, cells, extra, polyCount) => {
          let n = 0;
          const client: RoutesSender = {
            async send(command) {
              if (command instanceof CalculateIsolinesCommand) {
                const ring = [[[0, 0], [1, 0], [1, 1], [0, 0]]];
                return {
                  ...extra,
                  $metadata: { httpStatusCode: 200 },
                  PricingBucket: "x",
                  Isolines: [
                    {
                      ...extra,
                      Distance: 5,
                      Geometries: Array.from({ length: polyCount }, () => ({
                        ...extra,
                        Polygon: ring,
                        Hole: "h",
                      })),
                    },
                  ],
                };
              }
              if (command instanceof CalculateRouteMatrixCommand) {
                const input = command.input;
                const rows = input.Origins?.length ?? 0;
                const cols = input.Destinations?.length ?? 0;
                return {
                  ...extra,
                  $metadata: {},
                  PricingBucket: "x",
                  RouteMatrix: Array.from({ length: rows }, () =>
                    Array.from({ length: cols }, () => cells[n++ % cells.length]),
                  ),
                };
              }
              throw new Error("unexpected command");
            },
          };

          const result = await runRouting(board as unknown as WireBoard, client);

          expect(Object.keys(result).sort()).toEqual(["isolines", "minutes"]);
          expect(result.isolines).toHaveLength(board.anchors.length);
          result.isolines.forEach((iso, i) => {
            expect(Object.keys(iso).sort()).toEqual(["anchorIndex", "polygons"]);
            expect(iso.anchorIndex).toBe(i);
            expect(iso.polygons).toHaveLength(polyCount);
          });
          expect(result.minutes).toHaveLength(board.homes.length);
          for (const row of result.minutes) {
            expect(row).toHaveLength(board.anchors.length);
            for (const cell of row) {
              expect(cell === null || Number.isInteger(cell)).toBe(true);
            }
          }
          const serialised = JSON.stringify(result);
          for (const m of MARKERS) expect(serialised).not.toContain(`"${m}"`);
        },
      ),
      { numRuns: 100 },
    );
  });
});
