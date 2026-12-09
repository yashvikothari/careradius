import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const dir = path.resolve(__dirname, "..", "infra");
const raw = (f: string) => readFileSync(path.join(dir, f), "utf8");
const load = (f: string) => JSON.parse(raw(f));

const perms = load("perms.template.json");
const trust = load("trust.template.json");
const table = load("rate-limit-table.json");
const ttl = load("rate-limit-table-ttl.json");

type Stmt = { Sid: string; Effect: string; Action: string | string[]; Resource: string | string[] };
const statements: Stmt[] = perms.Statement;
const actionsOf = (s: Stmt) => (Array.isArray(s.Action) ? s.Action : [s.Action]);
const resourcesOf = (s: Stmt) => (Array.isArray(s.Resource) ? s.Resource : [s.Resource]);
const allActions = statements.flatMap(actionsOf);

const DDB = ["dynamodb:UpdateItem", "dynamodb:PutItem", "dynamodb:GetItem"];
const GEO = ["geo-routes:CalculateIsolines", "geo-routes:CalculateRouteMatrix", "geo-routes:CalculateRoutes"];
const ALLOW = new Set([
  "logs:CreateLogGroup",
  "logs:CreateLogStream",
  "logs:PutLogEvents",
  "amplifygen3:StartCacheRevalidation",
  "amplifygen3:ResetCache",
  "amplifygen3:Connect",
  "signin:CreateOAuth2Token",
  ...DDB,
  ...GEO,
]);

describe("infra least-privilege policy", () => {
  it("DynamoDB actions are exactly UpdateItem/PutItem/GetItem on one rate-limit table", () => {
    const ddb = statements.filter((s) => actionsOf(s).some((a) => a.startsWith("dynamodb:")));
    expect(ddb.flatMap(actionsOf).sort()).toEqual([...DDB].sort());
    const resources = ddb.flatMap(resourcesOf);
    expect(resources).toHaveLength(1);
    expect(resources[0]).toMatch(/^arn:aws:dynamodb:[^:]+:[^:]+:table\/careradius-rate-limits$/);
  });

  it("Location actions are exactly the three geo-routes calls", () => {
    const geo = allActions.filter((a) => a.startsWith("geo-routes:"));
    expect([...geo].sort()).toEqual([...GEO].sort());
  });

  it("has no wildcard actions", () => {
    for (const a of allActions) {
      expect(a).not.toBe("*");
      expect(a.endsWith(":*")).toBe(false);
    }
  });

  it("never references PowerUserAccess", () => {
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) expect(raw(f)).not.toContain("PowerUserAccess");
  });

  it("every action is in the explicit allow-list and all statements Allow", () => {
    for (const a of allActions) expect(ALLOW.has(a), a).toBe(true);
    for (const s of statements) expect(s.Effect).toBe("Allow");
  });

  it('Resource "*" appears only for geo-routes and signin statements', () => {
    for (const s of statements) {
      if (resourcesOf(s).includes("*")) {
        for (const a of actionsOf(s)) expect(/^(geo-routes|signin):/.test(a), `${s.Sid}: ${a}`).toBe(true);
      }
    }
  });

  it("trust policy is scoped to amplifygen3 with SourceAccount and SourceArn conditions", () => {
    expect(trust.Statement).toHaveLength(1);
    const st = trust.Statement[0];
    expect(st.Effect).toBe("Allow");
    expect(st.Principal).toEqual({ Service: "amplifygen3.amazonaws.com" });
    expect(st.Action).toBe("sts:AssumeRole");
    const cond = JSON.stringify(st.Condition);
    expect(cond).toContain("aws:SourceAccount");
    expect(cond).toContain("aws:SourceArn");
    const arn = Object.values(st.Condition).flatMap((c) => Object.entries(c as object)).find(([k]) => k === "aws:SourceArn")![1];
    expect(arn).toMatch(/^arn:aws:amplifygen3:[^:]+:[^:]+:app\/careradius\/environment\/[^/:*]+$/);
    expect(arn).toBe("arn:aws:amplifygen3:<region>:<account>:app/careradius/environment/<env>");
  });

  it("contains no account IDs, access keys, or secrets in any infra file", () => {
    for (const f of readdirSync(dir)) {
      const text = raw(f);
      expect(text, f).not.toMatch(/(?<!\d)\d{12}(?!\d)/);
      expect(text, f).not.toMatch(/\b(AKIA|ASIA)[A-Z0-9]{12,}\b/);
      if (f.endsWith(".json")) expect(text, f).not.toMatch(/secret|password|aws_secret_access_key|BEGIN [A-Z ]*PRIVATE KEY/i);
    }
  });

  it("rate-limit table is pk:S, on-demand, with TTL on expiresAt", () => {
    expect(table.TableName).toBe("careradius-rate-limits");
    expect(table.AttributeDefinitions).toEqual([{ AttributeName: "pk", AttributeType: "S" }]);
    expect(table.KeySchema).toEqual([{ AttributeName: "pk", KeyType: "HASH" }]);
    expect(table.BillingMode).toBe("PAY_PER_REQUEST");
    expect(ttl.TableName).toBe("careradius-rate-limits");
    expect(ttl.TimeToLiveSpecification).toEqual({ Enabled: true, AttributeName: "expiresAt" });
  });
});
