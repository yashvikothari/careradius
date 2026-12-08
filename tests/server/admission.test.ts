import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { admit, buildAdmissionTransaction } from "../../src/server/admission";
import {
  dayWindow,
  decide,
  hourWindow,
  idemExpiresAt,
  type RlConfig,
  type RlState,
} from "../../src/server/rate-limiter";
import { FakeCancellationError, FakeDynamo } from "./fake-dynamodb";

const TABLE = "t";
const NOW = Date.UTC(2025, 5, 15, 10, 30, 0);

function setup(limits = { perClientPerHour: 2, globalPerDay: 3 }) {
  const db = new FakeDynamo();
  const call = (clientHash: string, idemKey: string, now = NOW) =>
    admit({ clientHash, idemKey, now }, { client: db, table: TABLE, config: limits });
  return { db, call, limits };
}

/** Rebuilds the pure model state from the fake's table. */
function toModel(db: FakeDynamo): RlState {
  const s: RlState = { clientHour: new Map(), globalDay: new Map(), idem: new Map() };
  for (const [pk, item] of db.table(TABLE)) {
    if (pk.startsWith("C#")) s.clientHour.set(pk.slice(2), Number(item.n!.N));
    else if (pk.startsWith("G#")) s.globalDay.set(pk.slice(2), Number(item.n!.N));
    else if (pk.startsWith("I#")) s.idem.set(pk.slice(2), Number(item.expiresAt!.N));
  }
  return s;
}

describe("buildAdmissionTransaction", () => {
  it("builds idempotency Put, client Update, global Update with the expected conditions", () => {
    const limits = { perClientPerHour: 5, globalPerDay: 100 };
    const items = buildAdmissionTransaction({ clientHash: "h", idemKey: "k", now: NOW }, TABLE, limits)
      .input.TransactItems!;
    expect(items).toHaveLength(3);
    const [put, client, global] = items;
    expect(put!.Put!.ConditionExpression).toBe("attribute_not_exists(pk) OR expiresAt < :now");
    expect(put!.Put!.ExpressionAttributeValues![":now"]).toEqual({ N: String(Math.floor(NOW / 1000)) });
    expect(put!.Put!.Item!.pk).toEqual({ S: "I#h#k" });
    const cfg: RlConfig = { ...limits, idempotencyTtlSec: 300 };
    expect(put!.Put!.Item!.expiresAt).toEqual({ N: String(idemExpiresAt(NOW, cfg)) });
    for (const u of [client!.Update!, global!.Update!]) {
      expect(u.ConditionExpression).toBe("attribute_not_exists(#n) OR #n < :limit");
      expect(u.UpdateExpression).toContain("ADD #n :one");
      expect(u.ExpressionAttributeValues![":one"]).toEqual({ N: "1" });
    }
    expect(client!.Update!.Key).toEqual({ pk: { S: `C#h#${hourWindow(NOW).key}` } });
    expect(client!.Update!.ExpressionAttributeValues![":limit"]).toEqual({ N: "5" });
    expect(global!.Update!.Key).toEqual({ pk: { S: `G#${dayWindow(NOW).key}` } });
    expect(global!.Update!.ExpressionAttributeValues![":limit"]).toEqual({ N: "100" });
  });
});

describe("admit with in-memory DynamoDB fake", () => {
  it("admits and counts a fresh request", async () => {
    const { db, call } = setup();
    expect(await call("a", "k1")).toEqual({ admit: true, replay: false });
    const t = db.table(TABLE);
    expect(t.get(`C#a#${hourWindow(NOW).key}`)!.n).toEqual({ N: "1" });
    expect(t.get(`G#${dayWindow(NOW).key}`)!.n).toEqual({ N: "1" });
    expect(t.has("I#a#k1")).toBe(true);
  });

  it("replay admits without a new count", async () => {
    const { db, call } = setup();
    await call("a", "k1");
    const before = db.snapshot();
    expect(await call("a", "k1", NOW + 1000)).toEqual({ admit: true, replay: true });
    expect(db.snapshot()).toBe(before);
  });

  it("an expired idempotency record counts as a new request", async () => {
    const { call } = setup({ perClientPerHour: 5, globalPerDay: 10 });
    await call("a", "k1");
    expect(await call("a", "k1", NOW + 301_000)).toEqual({ admit: true, replay: false });
  });

  it("client limit denial changes nothing", async () => {
    const { db, call } = setup();
    await call("a", "k1");
    await call("a", "k2");
    const before = db.snapshot();
    const r = await call("a", "k3");
    expect(r).toEqual({ admit: false, limit: "client", resetsAt: hourWindow(NOW).endMs });
    expect(db.snapshot()).toBe(before);
    expect(db.table(TABLE).has("I#a#k3")).toBe(false);
  });

  it("global limit denial changes nothing", async () => {
    const { db, call } = setup();
    await call("a", "k1");
    await call("a", "k2");
    await call("b", "k1");
    const before = db.snapshot();
    const r = await call("c", "k1");
    expect(r).toEqual({ admit: false, limit: "global", resetsAt: dayWindow(NOW).endMs });
    expect(db.snapshot()).toBe(before);
    expect(db.table(TABLE).has("I#c#k1")).toBe(false);
  });

  it("client limit wins when both limits are reached", async () => {
    const { call } = setup({ perClientPerHour: 1, globalPerDay: 1 });
    await call("a", "k1");
    expect(await call("a", "k2")).toMatchObject({ admit: false, limit: "client" });
  });

  it("denies with RATE_LIMIT_UNAVAILABLE on any DynamoDB failure", async () => {
    const { db, call } = setup();
    const before = db.snapshot();
    for (const err of [
      new Error("network"),
      Object.assign(new Error("throttle"), { name: "ProvisionedThroughputExceededException" }),
      new FakeCancellationError([{ Code: "TransactionConflict" }, { Code: "None" }, { Code: "None" }]),
      new FakeCancellationError([{ Code: "ThrottlingError" }, { Code: "None" }, { Code: "None" }]),
    ]) {
      db.failWith = err;
      expect(await call("a", "k1")).toEqual({
        admit: false,
        limit: "unavailable",
        code: "RATE_LIMIT_UNAVAILABLE",
      });
    }
    expect(db.snapshot()).toBe(before);
  });

  it("matches the pure model over random request sequences", () => {
    const reqArb = fc.record({
      client: fc.constantFrom("a", "b", "c"),
      idem: fc.constantFrom("k1", "k2", "k3", "k4"),
      dt: fc.integer({ min: 0, max: 400_000 }),
    });
    return fc.assert(
      fc.asyncProperty(
        fc.array(reqArb, { maxLength: 25 }),
        fc.integer({ min: 1, max: 4 }),
        fc.integer({ min: 1, max: 8 }),
        async (reqs, perClient, globalCap) => {
          const limits = { perClientPerHour: perClient, globalPerDay: globalCap };
          const cfg: RlConfig = { ...limits, idempotencyTtlSec: 300 };
          const db = new FakeDynamo();
          let model: RlState = { clientHour: new Map(), globalDay: new Map(), idem: new Map() };
          let now = NOW;
          for (const r of reqs) {
            now += r.dt;
            const before = db.snapshot();
            const actual = await admit(
              { clientHash: r.client, idemKey: r.idem, now },
              { client: db, table: TABLE, config: limits },
            );
            const m = decide(model, { clientHash: r.client, idemKey: r.idem, now }, cfg);
            expect(actual).toEqual(m.decision);
            model = m.next;
            if (!actual.admit || ("replay" in actual && actual.replay)) {
              expect(db.snapshot()).toBe(before);
            }
            const fromDb = toModel(db);
            expect(fromDb.clientHour).toEqual(model.clientHour);
            expect(fromDb.globalDay).toEqual(model.globalDay);
            expect(fromDb.idem).toEqual(model.idem);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
