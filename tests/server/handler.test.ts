import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const aws = vi.hoisted(() => ({
  dynamoSend: vi.fn(),
  routesSend: vi.fn(),
}));

vi.mock("@aws-sdk/client-dynamodb", async (importActual) => {
  const actual = await importActual<typeof import("@aws-sdk/client-dynamodb")>();
  class DynamoDBClient {
    send = aws.dynamoSend;
  }
  return { ...actual, DynamoDBClient };
});

vi.mock("@aws-sdk/client-geo-routes", async (importActual) => {
  const actual = await importActual<typeof import("@aws-sdk/client-geo-routes")>();
  class GeoRoutesClient {
    send = aws.routesSend;
  }
  return { ...actual, GeoRoutesClient };
});

vi.mock("@aws-sdk/credential-providers", () => ({ fromIni: vi.fn() }));

import { handleLiveCheck, methodNotAllowed, type HandlerDeps } from "../../src/server/handler";

const IDEM = "123e4567-e89b-42d3-a456-426614174000";

const validBoard = {
  anchors: [{ type: "Hospital", label: "H", lon: 77.59, lat: 12.97, allowedMinutes: 15 }],
  homes: [{ label: "A", lon: 77.6, lat: 12.98 }],
};

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/live-check", {
    method: "POST",
    headers: { "Idempotency-Key": IDEM, "x-forwarded-for": "203.0.113.5", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function spyDeps(): HandlerDeps & {
  admit: ReturnType<typeof vi.fn>;
  run: ReturnType<typeof vi.fn>;
} {
  return {
    isEnabled: () => process.env.LIVE_ROUTING_ENABLED === "true",
    admit: vi.fn(async () => ({ admit: true as const, replay: false })),
    run: vi.fn(async () => ({ isolines: [], minutes: [[5]] })),
    clientHash: () => "hash",
    trustedProxyHops: () => 1,
    logger: { log() {} },
  };
}

const originalFlag = process.env.LIVE_ROUTING_ENABLED;

beforeEach(() => {
  aws.dynamoSend.mockReset();
  aws.routesSend.mockReset();
  process.env.RATE_LIMIT_SALT = "test-salt";
});

afterEach(() => {
  if (originalFlag === undefined) delete process.env.LIVE_ROUTING_ENABLED;
  else process.env.LIVE_ROUTING_ENABLED = originalFlag;
});

describe("handleLiveCheck kill switch", () => {
  // Feature: care-radius-resilience-engine, Property 20: Kill switch
  // **Validates: Requirements 13.1, 13.3, 13.4**
  it("returns 503 LIVE_ROUTING_DISABLED for any flag value other than exactly 'true'", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.option(
          fc.oneof(
            fc.string(),
            fc.constantFrom("TRUE", "True", "true ", " true", "1", "yes", "false", ""),
          ).filter((v) => v !== "true"),
          { nil: undefined },
        ),
        async (value) => {
          if (value === undefined) delete process.env.LIVE_ROUTING_ENABLED;
          else process.env.LIVE_ROUTING_ENABLED = value;
          aws.dynamoSend.mockClear();
          aws.routesSend.mockClear();
          const deps = spyDeps();
          // Use the real kill switch, with spies on everything downstream.
          const { isLiveRoutingEnabled } = await import("../../src/server/kill-switch");
          const res = await handleLiveCheck(post(validBoard), { ...deps, isEnabled: isLiveRoutingEnabled });
          expect(res.status).toBe(503);
          expect((await res.json()).code).toBe("LIVE_ROUTING_DISABLED");
          expect(deps.run).not.toHaveBeenCalled();
          expect(deps.admit).not.toHaveBeenCalled();
          expect(aws.dynamoSend).not.toHaveBeenCalled();
          expect(aws.routesSend).not.toHaveBeenCalled();
        },
      ),
      { numRuns: 100 },
    );
  });

  it("reads the env var on every request", async () => {
    const { isLiveRoutingEnabled } = await import("../../src/server/kill-switch");
    const deps = { ...spyDeps(), isEnabled: isLiveRoutingEnabled };

    process.env.LIVE_ROUTING_ENABLED = "true";
    expect((await handleLiveCheck(post(validBoard), deps)).status).toBe(200);
    process.env.LIVE_ROUTING_ENABLED = "false";
    expect((await handleLiveCheck(post(validBoard), deps)).status).toBe(503);
    delete process.env.LIVE_ROUTING_ENABLED;
    expect((await handleLiveCheck(post(validBoard), deps)).status).toBe(503);
    process.env.LIVE_ROUTING_ENABLED = "true";
    expect((await handleLiveCheck(post(validBoard), deps)).status).toBe(200);
  });
});

describe("handleLiveCheck examples", () => {
  it("methodNotAllowed returns 405 with Allow: POST", async () => {
    const res = methodNotAllowed();
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("POST");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("sets Cache-Control: no-store on success and on every error", async () => {
    process.env.LIVE_ROUTING_ENABLED = "true";
    const responses: Response[] = [];
    responses.push(await handleLiveCheck(post(validBoard), spyDeps())); // 200
    responses.push(await handleLiveCheck(post("{nope"), spyDeps())); // 400 malformed
    responses.push(await handleLiveCheck(post(validBoard, { "Idempotency-Key": "x" }), spyDeps())); // 400 key
    responses.push(await handleLiveCheck(post(validBoard), { ...spyDeps(), isEnabled: () => false })); // 503
    responses.push(
      await handleLiveCheck(post("x".repeat(70000)), spyDeps()), // 413
    );
    responses.push(
      await handleLiveCheck(post(validBoard), {
        ...spyDeps(),
        admit: async () => ({ admit: false, limit: "client", resetsAt: 1 }),
      }), // 429
    );
    responses.push(
      await handleLiveCheck(post(validBoard), {
        ...spyDeps(),
        run: async () => {
          throw new Error("boom");
        },
      }), // 502
    );
    expect(responses.map((r) => r.status)).toEqual([200, 400, 400, 503, 413, 429, 502]);
    for (const r of responses) expect(r.headers.get("Cache-Control")).toBe("no-store");
  });

  it("denies with 503 RATE_LIMIT_UNAVAILABLE on a DynamoDB failure and makes no Location call", async () => {
    process.env.LIVE_ROUTING_ENABLED = "true";
    aws.dynamoSend.mockRejectedValue(new Error("dynamo down"));
    // Real admission and routing, with mocked AWS clients.
    const res = await handleLiveCheck(post(validBoard), { isEnabled: () => true, clientHash: () => "hash" });
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("RATE_LIMIT_UNAVAILABLE");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(aws.dynamoSend).toHaveBeenCalledTimes(1);
    expect(aws.routesSend).not.toHaveBeenCalled();
  });

  it("rejects limit fields in the body as unknown fields with 400", async () => {
    process.env.LIVE_ROUTING_ENABLED = "true";
    for (const field of ["perClientPerHour", "globalPerDay", "rateLimit"]) {
      const deps = spyDeps();
      const res = await handleLiveCheck(post({ ...validBoard, [field]: 1000 }), deps);
      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe("UNKNOWN_FIELD");
      expect(deps.admit).not.toHaveBeenCalled();
      expect(deps.run).not.toHaveBeenCalled();
    }
  });

  it("makes no AWS call when validation fails", async () => {
    process.env.LIVE_ROUTING_ENABLED = "true";
    const bad = [
      "{nope",
      { anchors: [], homes: validBoard.homes },
      { anchors: validBoard.anchors, homes: [] },
      { ...validBoard, extra: true },
      { anchors: [{ ...validBoard.anchors[0], allowedMinutes: 99 }], homes: validBoard.homes },
      { anchors: validBoard.anchors, homes: [{ lon: 500, lat: 0 }] },
    ];
    for (const body of bad) {
      // Real admission and routing, with mocked AWS clients.
      const res = await handleLiveCheck(post(body), { isEnabled: () => true, clientHash: () => "hash" });
      expect(res.status).toBe(400);
    }
    expect(aws.dynamoSend).not.toHaveBeenCalled();
    expect(aws.routesSend).not.toHaveBeenCalled();
  });
});
