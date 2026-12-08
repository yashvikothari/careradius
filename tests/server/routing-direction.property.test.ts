import { CalculateIsolinesCommand, CalculateRouteMatrixCommand } from "@aws-sdk/client-geo-routes";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runRouting, type RoutesSender } from "../../src/server/routing-service";
import type { WireBoard } from "../../src/validation/board-schema";

// Feature: care-radius-resilience-engine, Property 11: Direction rule and request shape
// **Validates: Requirements 3.4, 5.1, 5.2, 5.3, 6.1, 6.2, 6.3, 6.6, 6.7, 20.11**

const anchorArb = fc.record({
  type: fc.constantFrom("Caregiver", "Hospital", "Office", "Park" as const),
  lon: fc.double({ min: -180, max: 180, noNaN: true }),
  lat: fc.double({ min: -90, max: 90, noNaN: true }),
  allowedMinutes: fc.integer({ min: 1, max: 120 }),
});
const homeArb = fc.record({
  lon: fc.double({ min: -180, max: 180, noNaN: true }),
  lat: fc.double({ min: -90, max: 90, noNaN: true }),
});
const boardArb = fc.record({
  anchors: fc.array(anchorArb, { minLength: 1, maxLength: 6 }),
  homes: fc.array(homeArb, { minLength: 1, maxLength: 6 }),
}) as fc.Arbitrary<WireBoard>;

function fakeClient() {
  const isolines: CalculateIsolinesCommand[] = [];
  const matrices: CalculateRouteMatrixCommand[] = [];
  const client: RoutesSender = {
    async send(cmd) {
      if (cmd instanceof CalculateIsolinesCommand) {
        isolines.push(cmd);
        return { Isolines: [] };
      }
      matrices.push(cmd as CalculateRouteMatrixCommand);
      const i = cmd.input as { Origins: unknown[]; Destinations: unknown[] };
      return {
        RouteMatrix: i.Origins.map(() => i.Destinations.map(() => ({ Duration: 600 }))),
      };
    },
  };
  return { client, isolines, matrices };
}

const pos = (p: { lon: number; lat: number }) => [p.lon, p.lat];

describe("Property 11: Direction rule and request shape", () => {
  it("builds correct isoline and matrix requests", async () => {
    await fc.assert(
      fc.asyncProperty(boardArb, async (board) => {
        const { client, isolines, matrices } = fakeClient();
        await runRouting(board, client);

        // one isoline per anchor, in order
        expect(isolines).toHaveLength(board.anchors.length);
        board.anchors.forEach((a) => {
          const input = isolines.find((c) => {
            const i = c.input as unknown as Record<string, unknown>;
            const p = (i.Origin ?? i.Destination) as number[];
            return p[0] === a.lon && p[1] === a.lat && (i.Thresholds as { Time: number[] }).Time[0] === a.allowedMinutes * 60;
          })?.input as Record<string, unknown> | undefined;
          expect(input).toBeDefined();
          const i = input!;
          if (a.type === "Caregiver") {
            expect(i.Origin).toEqual(pos(a));
            expect(i.Destination).toBeUndefined();
          }
        });
        for (const c of isolines) {
          const i = c.input as unknown as Record<string, unknown>;
          expect(i.TravelMode).toBe("Car");
          expect(i.IsolineGeometryFormat).toBe("Simple");
          expect(i.DepartNow).toBeUndefined();
          expect(i.DepartureTime).toBeUndefined();
          expect(i.ArrivalTime).toBeUndefined();
          expect(i.Traffic).toBeUndefined();
          expect(i.Origin === undefined).not.toBe(i.Destination === undefined);
        }
        // per-anchor direction by index (via ordered sends)
        const caregiverCount = board.anchors.filter((a) => a.type === "Caregiver").length;
        expect(isolines.filter((c) => (c.input as { Origin?: unknown }).Origin !== undefined)).toHaveLength(
          caregiverCount,
        );
        expect(isolines.filter((c) => (c.input as { Destination?: unknown }).Destination !== undefined)).toHaveLength(
          board.anchors.length - caregiverCount,
        );

        // matrices
        const others = board.anchors.filter((a) => a.type !== "Caregiver");
        const expected = (caregiverCount > 0 ? 1 : 0) + (others.length > 0 ? 1 : 0);
        expect(matrices).toHaveLength(expected);
        expect(matrices.length).toBeLessThanOrEqual(2);
        const homes = board.homes.map(pos);
        for (const m of matrices) {
          const i = m.input as {
            Origins: { Position: number[] }[];
            Destinations: { Position: number[] }[];
            TravelMode?: string;
          } & Record<string, unknown>;
          expect(i.TravelMode).toBe("Car");
          expect(i.DepartNow).toBeUndefined();
          expect(i.DepartureTime).toBeUndefined();
          expect(i.Traffic).toBeUndefined();
          const o = i.Origins.map((x) => x.Position);
          const d = i.Destinations.map((x) => x.Position);
          if (JSON.stringify(o) === JSON.stringify(homes) && JSON.stringify(d) === JSON.stringify(others.map(pos))) continue;
          expect(o).toEqual(board.anchors.filter((a) => a.type === "Caregiver").map(pos));
          expect(d).toEqual(homes);
        }
      }),
      { numRuns: 100 },
    );
  });

  it("uses Origin for Caregiver and Destination for others (example)", async () => {
    const board: WireBoard = {
      anchors: [
        { type: "Caregiver", lon: 1, lat: 2, allowedMinutes: 10 },
        { type: "Hospital", lon: 3, lat: 4, allowedMinutes: 20 },
      ],
      homes: [{ lon: 5, lat: 6 }],
    };
    const { client, isolines } = fakeClient();
    await runRouting(board, client);
    expect(isolines[0].input).toMatchObject({ Origin: [1, 2], Thresholds: { Time: [600] } });
    expect(isolines[1].input).toMatchObject({ Destination: [3, 4], Thresholds: { Time: [1200] } });
  });
});
