import "server-only";

import {
  CalculateIsolinesCommand,
  CalculateRouteMatrixCommand,
  GeoRoutesClient,
} from "@aws-sdk/client-geo-routes";
import { fromIni } from "@aws-sdk/credential-providers";
import { estimatedMinutes } from "../engine/minutes";
import type { LiveResponse, WireBoard } from "../validation/board-schema";

export const REGION = "ap-south-1";

/** Generic upstream failure. Never carries the SDK message. */
export class UpstreamError extends Error {
  readonly code = "UPSTREAM_ERROR";
  constructor() {
    super("upstream routing error");
    this.name = "UpstreamError";
  }
}

/** Minimal client surface used by the service (lets tests inject a fake, never AWS). */
export interface RoutesSender {
  send(command: CalculateIsolinesCommand | CalculateRouteMatrixCommand): Promise<unknown>;
}

export function createRoutesClient(): GeoRoutesClient {
  const profile = process.env.AWS_PROFILE;
  return new GeoRoutesClient({
    region: REGION,
    ...(profile ? { credentials: fromIni({ profile: "careradius" }) } : {}),
  });
}

type Position = [number, number];
type MatrixCell = { Duration?: number; Error?: unknown } | null | undefined;

const cellMinutes = (cell: MatrixCell): number | null => {
  if (!cell || cell.Error != null) return null;
  const d = cell.Duration;
  return typeof d === "number" ? estimatedMinutes(d) : null;
};

async function matrix(
  client: RoutesSender,
  origins: Position[],
  destinations: Position[],
): Promise<MatrixCell[][]> {
  const res = (await client.send(
    new CalculateRouteMatrixCommand({
      Origins: origins.map((Position) => ({ Position })),
      Destinations: destinations.map((Position) => ({ Position })),
      RoutingBoundary: { Unbounded: true },
      TravelMode: "Car",
    }),
  )) as { RouteMatrix?: MatrixCell[][] };
  return res.RouteMatrix ?? [];
}

async function isoline(
  client: RoutesSender,
  anchor: WireBoard["anchors"][number],
): Promise<number[][][][]> {
  const pos: Position = [anchor.lon, anchor.lat];
  const res = (await client.send(
    new CalculateIsolinesCommand({
      ...(anchor.type === "Caregiver" ? { Origin: pos } : { Destination: pos }),
      Thresholds: { Time: [anchor.allowedMinutes * 60] },
      TravelMode: "Car",
      IsolineGeometryFormat: "Simple",
    }),
  )) as { Isolines?: { Geometries?: { Polygon?: number[][][] }[] }[] };
  const polygons: number[][][][] = [];
  for (const iso of res.Isolines ?? []) {
    for (const g of iso.Geometries ?? []) if (g.Polygon) polygons.push(g.Polygon);
  }
  return polygons;
}

/**
 * Runs one isoline call per anchor and at most two matrix calls.
 * Returns only { isolines, minutes } with minutes[homeIndex][anchorIndex].
 * Any SDK failure becomes a generic UpstreamError.
 */
export async function runRouting(
  board: WireBoard,
  client: RoutesSender = createRoutesClient(),
): Promise<LiveResponse> {
  try {
    const { anchors, homes } = board;
    const homePos: Position[] = homes.map((h) => [h.lon, h.lat]);
    const caregiverIdx: number[] = [];
    const otherIdx: number[] = [];
    anchors.forEach((a, i) => (a.type === "Caregiver" ? caregiverIdx : otherIdx).push(i));
    const pos = (i: number): Position => [anchors[i].lon, anchors[i].lat];

    const [polygonSets, fromCaregivers, toOthers] = await Promise.all([
      Promise.all(anchors.map((a) => isoline(client, a))),
      caregiverIdx.length > 0
        ? matrix(client, caregiverIdx.map(pos), homePos)
        : Promise.resolve([] as MatrixCell[][]),
      otherIdx.length > 0
        ? matrix(client, homePos, otherIdx.map(pos))
        : Promise.resolve([] as MatrixCell[][]),
    ]);

    const minutes: (number | null)[][] = homes.map(() => anchors.map(() => null));
    caregiverIdx.forEach((ai, ci) =>
      homes.forEach((_, hi) => {
        minutes[hi][ai] = cellMinutes(fromCaregivers[ci]?.[hi]);
      }),
    );
    otherIdx.forEach((ai, oi) =>
      homes.forEach((_, hi) => {
        minutes[hi][ai] = cellMinutes(toOthers[hi]?.[oi]);
      }),
    );

    return {
      isolines: polygonSets.map((polygons, anchorIndex) => ({ anchorIndex, polygons })),
      minutes,
    };
  } catch {
    throw new UpstreamError();
  }
}
