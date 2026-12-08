import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * Guest bundle guardrail. Requirements 2.2, 15.7.
 * The guest page's initial JS must not contain @turf/*, @aws-sdk/* or @aws-amplifygen3/*.
 * Initial chunks are collected from the build manifest (root/polyfill/bootstrap chunks) and from the
 * app router client reference manifest of `/` (entryJSFiles and client module chunks).
 */

const ROOT = path.resolve(__dirname, "..");
const NEXT_DIR = path.join(ROOT, ".next");
const BUILD_MANIFEST = path.join(NEXT_DIR, "build-manifest.json");
const PAGE_MANIFEST = path.join(NEXT_DIR, "server", "app", "page_client-reference-manifest.js");

const FORBIDDEN = [/@turf\//, /@aws-sdk\//, /@aws-amplifygen3\//];

function buildIsPresent(): boolean {
  return existsSync(path.join(NEXT_DIR, "BUILD_ID")) && existsSync(BUILD_MANIFEST) && existsSync(PAGE_MANIFEST);
}

/** Normalizes a chunk reference ("static/chunks/x.js" or "/_next/static/chunks/x.js") to a path under .next. */
function toNextPath(ref: string): string | null {
  const clean = ref.replace(/^\/_next\//, "").replace(/^\//, "");
  if (!clean.endsWith(".js")) return null;
  return path.join(NEXT_DIR, ...clean.split("/"));
}

function collectInitialChunks(): string[] {
  const refs = new Set<string>();

  const build = JSON.parse(readFileSync(BUILD_MANIFEST, "utf8")) as {
    polyfillFiles?: string[];
    rootMainFiles?: string[];
    pagesChunkGroupBootstrapParams?: Record<string, { otherChunks?: string[] }>;
    pages?: Record<string, string[]>;
  };
  for (const f of build.polyfillFiles ?? []) refs.add(f);
  for (const f of build.rootMainFiles ?? []) refs.add(f);
  for (const f of build.pagesChunkGroupBootstrapParams?.["/page"]?.otherChunks ?? []) refs.add(f);
  for (const f of build.pages?.["/"] ?? []) refs.add(f);

  // The manifest file assigns the object to globalThis.__RSC_MANIFEST["/page"].
  const globalLike: { __RSC_MANIFEST?: Record<string, unknown> } = {};
  new Function("globalThis", readFileSync(PAGE_MANIFEST, "utf8"))(globalLike);
  const entry = globalLike.__RSC_MANIFEST?.["/page"] as
    | {
        entryJSFiles?: Record<string, string[]>;
        clientModules?: Record<string, { chunks?: string[] }>;
      }
    | undefined;
  expect(entry, "client reference manifest for / is readable").toBeDefined();

  for (const [key, files] of Object.entries(entry?.entryJSFiles ?? {})) {
    if (key.endsWith("/app/page") || key.endsWith("/app/layout")) for (const f of files) refs.add(f);
  }
  for (const mod of Object.values(entry?.clientModules ?? {})) {
    for (const f of mod.chunks ?? []) refs.add(f);
  }

  const files = new Set<string>();
  for (const ref of refs) {
    const p = toNextPath(ref);
    if (p) files.add(p);
  }
  return [...files].sort();
}

describe("guest bundle guardrail (Requirements 2.2, 15.7)", () => {
  beforeAll(() => {
    if (!buildIsPresent()) {
      execSync("npm run build", { cwd: ROOT, stdio: "pipe", timeout: 600_000 });
    }
  }, 660_000);

  it("the / page initial chunks contain no @turf/*, @aws-sdk/* or @aws-amplifygen3/*", () => {
    expect(buildIsPresent()).toBe(true);
    const chunks = collectInitialChunks();
    expect(chunks.length).toBeGreaterThan(0);

    const offenders: string[] = [];
    for (const file of chunks) {
      expect(existsSync(file), `initial chunk exists: ${file}`).toBe(true);
      const text = readFileSync(file, "utf8");
      for (const re of FORBIDDEN) {
        if (re.test(text)) offenders.push(`${path.relative(ROOT, file)} matches ${re}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
