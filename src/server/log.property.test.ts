import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WireBoard } from "../validation/board-schema";
import type { AdmissionResult } from "./admission";
import { handleLiveCheck } from "./handler";
import { errorSummary, formatLogLine, redact, requestLogger } from "./log";

const KEYS = ["anchors", "durationMs", "homes", "outcome", "rateLimit", "ts"];
const IDEM = "123e4567-e89b-42d3-a456-426614174000";

// Coordinates with 5 decimals and a non-zero last digit, so every formatting is long and distinctive.
const arbCoord = (max: number) =>
  fc
    .integer({ min: 100000, max: max * 100000 - 1 })
    .filter((n) => n % 10 !== 0)
    .chain((n) => fc.boolean().map((neg) => (neg ? -n : n) / 100000));

const arbLabel = fc.stringMatching(/^[a-z]{8,12}$/).map((s) => `Lbl${s}`);

const arbBoard: fc.Arbitrary<WireBoard> = fc.record({
  anchors: fc.array(
    fc.record({
      type: fc.constantFrom("Caregiver", "Hospital", "Office", "Park" as const),
      label: arbLabel,
      lon: arbCoord(179),
      lat: arbCoord(89),
      allowedMinutes: fc.integer({ min: 1, max: 30 }),
    }),
    { minLength: 1, maxLength: 5 },
  ) as fc.Arbitrary<WireBoard["anchors"]>,
  homes: fc.array(
    fc.record({ label: arbLabel, lon: arbCoord(179), lat: arbCoord(89) }),
    { minLength: 1, maxLength: 3 },
  ),
});

type Scenario =
  | "ok"
  | "upstream-coord-error"
  | "client-limit"
  | "global-limit"
  | "admit-throws-coord-error"
  | "disabled"
  | "bad-idem"
  | "malformed-body"
  | "invalid-coordinate";

const arbScenario: fc.Arbitrary<Scenario> = fc.constantFrom(
  "ok",
  "upstream-coord-error",
  "client-limit",
  "global-limit",
  "admit-throws-coord-error",
  "disabled",
  "bad-idem",
  "malformed-body",
  "invalid-coordinate",
);

/** Every textual form in which a coordinate could leak. */
function forms(v: number): string[] {
  const out = new Set<string>([String(v), String(Math.abs(v)), v.toFixed(5), Math.abs(v).toFixed(5)]);
  out.add(v.toFixed(4));
  out.add(v.toExponential());
  return [...out];
}

function allCoords(board: WireBoard): number[] {
  return [...board.anchors, ...board.homes].flatMap((p) => [p.lon, p.lat]);
}

describe("log content (Property 23)", () => {
  let captured: string[];
  let restores: Array<() => void>;

  beforeEach(() => {
    captured = [];
    restores = [];
    for (const m of ["log", "info", "warn", "error", "debug"] as const) {
      const spy = vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
        captured.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
      });
      restores.push(() => spy.mockRestore());
    }
    const w = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: unknown) => {
      captured.push(String(chunk));
      return true;
    }) as typeof process.stdout.write);
    restores.push(() => w.mockRestore());
  });

  afterEach(() => restores.forEach((r) => r()));

  // Feature: care-radius-resilience-engine, Property 23: Logs contain no coordinates
  // **Validates: Requirements 16.1, 16.2, 16.3**
  it("handler output has only whitelisted keys and never contains coordinates, labels, or the body", async () => {
    await fc.assert(
      fc.asyncProperty(arbBoard, arbScenario, async (board, scenario) => {
        captured.length = 0;
        const coords = allCoords(board);
        const coordText = coords.map((c) => String(c)).join(", ");
        let body = JSON.stringify(board);
        if (scenario === "malformed-body") body = `{"anchors": [${coordText}` ;
        if (scenario === "invalid-coordinate") {
          body = JSON.stringify({ ...board, homes: [{ lon: 999.12345, lat: board.homes[0].lat }] });
        }
        const admitDecision: AdmissionResult =
          scenario === "client-limit"
            ? { admit: false, limit: "client", resetsAt: 1 }
            : scenario === "global-limit"
              ? { admit: false, limit: "global", resetsAt: 1 }
              : { admit: true, replay: false };

        const request = new Request("http://localhost/api/live-check", {
          method: "POST",
          body,
          headers: {
            "content-type": "application/json",
            "idempotency-key": scenario === "bad-idem" ? `bad-${coordText}` : IDEM,
            "x-forwarded-for": "203.0.113.7",
          },
        });

        await handleLiveCheck(request, {
          isEnabled: () => scenario !== "disabled",
          clientHash: () => "h".repeat(64),
          trustedProxyHops: () => 1,
          logger: requestLogger,
          admit: async () => {
            if (scenario === "admit-throws-coord-error") throw new Error(`Dynamo failed near ${coordText}`);
            return admitDecision;
          },
          run: async () => {
            if (scenario === "upstream-coord-error") {
              const e = new Error(`Position [${coords[0]}, ${coords[1]}] invalid: ${body}`);
              (e as { $metadata?: unknown }).$metadata = { httpStatusCode: 400 };
              throw e;
            }
            return { isolines: [], minutes: board.homes.map(() => board.anchors.map(() => 5)) };
          },
        });

        const output = captured.join("\n");
        const lines = captured.flatMap((c) => c.split("\n")).filter((l) => l.length > 0);
        expect(lines).toHaveLength(1);

        const parsed = JSON.parse(lines[0]) as Record<string, unknown>;
        expect(Object.keys(parsed).sort()).toEqual(KEYS);
        expect(parsed.anchors).toBeTypeOf("number");
        expect(parsed.homes).toBeTypeOf("number");
        expect(parsed.durationMs).toBeTypeOf("number");

        for (const c of coords) {
          for (const f of forms(c)) expect(output).not.toContain(f);
        }
        for (const a of [...board.anchors, ...board.homes]) expect(output).not.toContain(a.label as string);
        expect(output).not.toContain(body);
        expect(output).not.toContain("Dynamo failed");
        expect(output).not.toContain("invalid:");
      }),
      { numRuns: 100 },
    );
  });

  // Feature: care-radius-resilience-engine, Property 23: Logs contain no coordinates
  // **Validates: Requirements 16.1, 16.2, 16.3**
  it("logger and formatLogLine redact coordinates in any string field and keep the key set", () => {
    fc.assert(
      fc.property(
        arbCoord(179),
        arbCoord(89),
        fc.string({ maxLength: 20 }).filter((s) => !/\d/.test(s)),
        (lon, lat, text) => {
          captured.length = 0;
          const outcome = `${text} ${lon},${lat} ${lon.toFixed(5)} ${lat.toExponential()}`;
          requestLogger.log({
            ts: new Date(0).toISOString(),
            outcome,
            anchors: 2,
            homes: 1,
            rateLimit: "admit",
            durationMs: 12.7,
          });
          const output = captured.join("\n");
          expect(captured).toHaveLength(1);
          expect(Object.keys(JSON.parse(captured[0])).sort()).toEqual(KEYS);
          for (const c of [lon, lat]) for (const f of forms(c)) expect(output).not.toContain(f);
          expect(formatLogLine({ ts: "x", outcome, anchors: 1, homes: 1, rateLimit: "n/a", durationMs: 1 })).not.toContain(
            String(lon),
          );
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("redact", () => {
  it("replaces decimal and exponent numbers", () => {
    expect(redact("at 12.9716, -77.5946")).toBe("at [redacted], [redacted]");
    expect(redact("1e-5 and 2.5E+3")).toBe("[redacted] and [redacted]");
  });

  it("leaves strings without coordinate-like numbers unchanged", () => {
    expect(redact("ThrottlingException")).toBe("ThrottlingException");
    expect(redact("status 502")).toBe("status 502");
    expect(redact("")).toBe("");
  });

  it("removes every generated coordinate", () => {
    fc.assert(
      fc.property(arbCoord(179), arbCoord(89), (lon, lat) => {
        const out = redact(`lon=${lon} lat=${lat} [${lon.toFixed(5)}, ${lat}]`);
        for (const c of [lon, lat]) for (const f of forms(c)) expect(out).not.toContain(f);
      }),
      { numRuns: 100 },
    );
  });

  it("errorSummary exposes only name and HTTP status", () => {
    const e = new Error("bad position 12.34567, 76.54321");
    e.name = "ValidationException";
    (e as { $metadata?: unknown }).$metadata = { httpStatusCode: 400 };
    expect(errorSummary(e)).toEqual({ name: "ValidationException", httpStatus: 400 });
    expect(errorSummary("12.34567")).toEqual({ name: "UnknownError" });
  });
});
