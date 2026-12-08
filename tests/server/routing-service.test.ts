import { afterEach, describe, expect, it, vi } from "vitest";
import { estimatedMinutes } from "../../src/engine/minutes";
import {
  REGION,
  UpstreamError,
  createRoutesClient,
  runRouting,
  type RoutesSender,
} from "../../src/server/routing-service";
import type { WireBoard } from "../../src/validation/board-schema";

const anchor = (type: string, lon: number, lat: number) => ({
  type,
  lon,
  lat,
  allowedMinutes: 30,
});

const board = (types: string[]): WireBoard =>
  ({
    anchors: types.map((t, i) => anchor(t, 77 + i * 0.01, 12 + i * 0.01)),
    homes: [
      { lon: 77.5, lat: 12.5 },
      { lon: 77.6, lat: 12.6 },
    ],
  }) as unknown as WireBoard;

type Cmd = { constructor: { name: string }; input: Record<string, unknown> };

const fake = (matrixCell: unknown = { Duration: 600 }): { client: RoutesSender; calls: Cmd[] } => {
  const calls: Cmd[] = [];
  const client: RoutesSender = {
    send: async (command) => {
      const c = command as unknown as Cmd;
      calls.push(c);
      if (c.constructor.name === "CalculateRouteMatrixCommand") {
        const rows = (c.input.Origins as unknown[]).length;
        const cols = (c.input.Destinations as unknown[]).length;
        return { RouteMatrix: Array.from({ length: rows }, () => Array(cols).fill(matrixCell)) };
      }
      return { Isolines: [{ Geometries: [{ Polygon: [[[0, 0]]] }] }] };
    },
  };
  return { client, calls };
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("runRouting", () => {
  it("maps SDK errors to a generic UpstreamError without echoing the message", async () => {
    const client: RoutesSender = {
      send: async () => {
        throw new Error("SECRET sdk detail arn:aws:xyz");
      },
    };
    const err = await runRouting(board(["Caregiver", "Hospital"]), client).catch((e) => e);
    expect(err).toBeInstanceOf(UpstreamError);
    expect(err.code).toBe("UPSTREAM_ERROR");
    expect(err.message).not.toContain("SECRET");
    expect(String(err.stack ?? "")).not.toContain("arn:aws");
  });

  it("turns a missing Duration into null", async () => {
    const { client } = fake({});
    const res = await runRouting(board(["Caregiver", "Hospital"]), client);
    expect(res.minutes).toEqual([
      [null, null],
      [null, null],
    ]);
  });

  it("converts present Duration via estimatedMinutes", async () => {
    const { client } = fake({ Duration: 600 });
    const res = await runRouting(board(["Caregiver"]), client);
    expect(res.minutes[0][0]).toBe(estimatedMinutes(600));
  });

  it("skips the matrix call for a direction with no anchors", async () => {
    const only = fake();
    await runRouting(board(["Caregiver", "Caregiver"]), only.client);
    const matrices = only.calls.filter((c) => c.constructor.name === "CalculateRouteMatrixCommand");
    expect(matrices).toHaveLength(1);

    const other = fake();
    await runRouting(board(["Hospital"]), other.client);
    expect(
      other.calls.filter((c) => c.constructor.name === "CalculateRouteMatrixCommand"),
    ).toHaveLength(1);

    const both = fake();
    await runRouting(board(["Caregiver", "Hospital"]), both.client);
    expect(
      both.calls.filter((c) => c.constructor.name === "CalculateRouteMatrixCommand"),
    ).toHaveLength(2);
  });
});

describe("createRoutesClient", () => {
  it("uses region ap-south-1", async () => {
    expect(REGION).toBe("ap-south-1");
    vi.stubEnv("AWS_PROFILE", "");
    expect(await createRoutesClient().config.region()).toBe("ap-south-1");
  });

  it("builds with the careradius profile only when AWS_PROFILE is set", async () => {
    vi.stubEnv("AWS_PROFILE", "");
    const withoutProfile = createRoutesClient();
    vi.stubEnv("AWS_PROFILE", "anything");
    const withProfile = createRoutesClient();
    expect(await withProfile.config.region()).toBe("ap-south-1");
    // Default provider chain differs from the explicit fromIni provider.
    expect(withProfile.config.credentials).not.toBe(withoutProfile.config.credentials);
  });
});
