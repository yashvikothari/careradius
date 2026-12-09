// Task 17.4: lint migrations/*.sql. Validates Requirements 15.3-15.6, 15.10.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = join(process.cwd(), "migrations");
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql"));
const sql = files.map((f) => readFileSync(join(DIR, f), "utf8")).join("\n");
// Strip comments so they cannot mask or trigger findings.
const code = sql.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
const TABLES = ["boards", "board_anchors", "board_homes"];

const statements = code.split(";").map((s) => s.trim()).filter(Boolean);
const policies = statements.filter((s) => /^create\s+policy\b/i.test(s));

describe("migration lint", () => {
  it("finds at least one migration", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(TABLES)("creates %s with RLS enabled", (t) => {
    expect(code).toMatch(new RegExp(`create\\s+table\\s+public\\.${t}\\b`, "i"));
    expect(code).toMatch(
      new RegExp(`alter\\s+table\\s+public\\.${t}\\s+enable\\s+row\\s+level\\s+security`, "i"),
    );
  });

  it.each(TABLES)("has policies on %s", (t) => {
    expect(policies.filter((p) => new RegExp(`on\\s+public\\.${t}\\b`, "i").test(p)).length).toBeGreaterThan(0);
  });

  it("uses (select auth.uid()) and never a bare auth.uid() in policies", () => {
    expect(policies.length).toBeGreaterThan(0);
    for (const p of policies) {
      const bare = p.replace(/\(\s*select\s+auth\.uid\(\)\s*\)/gi, "");
      expect(bare, p).not.toMatch(/auth\.uid\s*\(/i);
      expect(p).toMatch(/\(\s*select\s+auth\.uid\(\)\s*\)/i);
    }
  });

  it("grants only to authenticated, never anon or public", () => {
    const grants = statements.filter((s) => /^grant\b/i.test(s));
    expect(grants.length).toBeGreaterThan(0);
    for (const g of grants) {
      expect(g, g).toMatch(/\bto\s+authenticated\s*$/i);
      expect(g, g).not.toMatch(/\b(anon|public\s*$|service_role)\b/i);
    }
    for (const p of policies) {
      expect(p, p).toMatch(/\bto\s+authenticated\b/i);
      expect(p, p).not.toMatch(/\bto\s+(anon|public)\b/i);
    }
  });

  it.each(TABLES)("%s.owner_id defaults to auth.uid()", (t) => {
    const create = statements.find((s) => new RegExp(`^create\\s+table\\s+public\\.${t}\\b`, "i").test(s));
    expect(create).toBeDefined();
    expect(create).toMatch(/owner_id\s+text\s+not\s+null\s+default\s+auth\.uid\(\)/i);
  });

  it("contains no secrets or service-role/secret keys", () => {
    expect(sql).not.toMatch(/service[_-]?role/i);
    expect(sql).not.toMatch(/secret/i);
    expect(sql).not.toMatch(/\beyJ[A-Za-z0-9_-]{10,}\./); // JWT
    expect(sql).not.toMatch(/AKIA[0-9A-Z]{16}/);
    expect(sql).not.toMatch(/\b(password|api[_-]?key|private[_-]?key)\b\s*[=:]/i);
    expect(sql).not.toMatch(/\bsk_[A-Za-z0-9]{10,}/);
  });
});
