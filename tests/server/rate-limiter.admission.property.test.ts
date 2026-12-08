import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  decide,
  dayWindow,
  hourWindow,
  type RlConfig,
  type RlState,
} from "../../src/server/rate-limiter";

// Feature: care-radius-resilience-engine, Property 16: Admission never exceeds the limits
// **Validates: Requirements 12.1, 12.2, 12.3, 12.9, 12.8**

const BASE = Date.UTC(2025, 5, 15, 22, 0, 0); // near a day boundary so day windows can roll over

const emptyState = (): RlState => ({
  clientHour: new Map(),
  globalDay: new Map(),
  idem: new Map(),
});

const snapshot = (s: RlState) =>
  JSON.stringify([[...s.clientHour], [...s.globalDay], [...s.idem]]);

const cfgArb: fc.Arbitrary<RlConfig> = fc.record({
  perClientPerHour: fc.integer({ min: 1, max: 6 }),
  globalPerDay: fc.integer({ min: 1, max: 15 }),
  idempotencyTtlSec: fc.constant(300 as const),
});

const reqArb = fc.record({
  clientHash: fc.constantFrom("a", "b", "c"),
  idemKey: fc.constantFrom("k1", "k2", "k3", "k4", "k5", "k6", "k7", "k8"),
  now: fc.integer({ min: 0, max: 5 * 3_600_000 }).map((o) => BASE + o),
});

describe("Property 16: Admission never exceeds the limits", () => {
  it("never admits more than the per-client hourly or global daily limits, and denials change nothing", () => {
    fc.assert(
      fc.property(cfgArb, fc.array(reqArb, { maxLength: 80 }), (cfg, reqs) => {
        let state = emptyState();
        const clientAdmits = new Map<string, number>();
        const globalAdmits = new Map<string, number>();

        for (const req of reqs) {
          const before = snapshot(state);
          const { decision, next } = decide(state, req, cfg);

          if (decision.admit) {
            if (!decision.replay) {
              const ck = `${req.clientHash}#${hourWindow(req.now).key}`;
              const gk = dayWindow(req.now).key;
              clientAdmits.set(ck, (clientAdmits.get(ck) ?? 0) + 1);
              globalAdmits.set(gk, (globalAdmits.get(gk) ?? 0) + 1);
            } else {
              expect(snapshot(next)).toBe(before);
            }
          } else {
            // Denied: nothing changed (counters and idempotency record)
            expect(snapshot(next)).toBe(before);
            expect(next).toBe(state);
            expect(["client", "global"]).toContain(decision.limit);
            const w = decision.limit === "client" ? hourWindow(req.now) : dayWindow(req.now);
            expect(decision.resetsAt).toBe(w.endMs);
            expect(decision.resetsAt).toBeGreaterThan(req.now);
          }
          state = next;
        }

        for (const n of clientAdmits.values()) expect(n).toBeLessThanOrEqual(cfg.perClientPerHour);
        for (const n of globalAdmits.values()) expect(n).toBeLessThanOrEqual(cfg.globalPerDay);
      }),
      { numRuns: 200 },
    );
  });

  it("takes limits only from configuration, ignoring extra request fields", () => {
    fc.assert(
      fc.property(
        cfgArb,
        fc.array(reqArb, { maxLength: 40 }),
        fc.integer({ min: 1, max: 1000 }),
        (cfg, reqs, bogus) => {
          let a = emptyState();
          let b = emptyState();
          for (const req of reqs) {
            const ra = decide(a, req, cfg);
            const rb = decide(
              b,
              { ...req, perClientPerHour: bogus, globalPerDay: bogus, limit: bogus } as typeof req,
              cfg,
            );
            expect(rb.decision).toEqual(ra.decision);
            expect(snapshot(rb.next)).toBe(snapshot(ra.next));
            a = ra.next;
            b = rb.next;
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
