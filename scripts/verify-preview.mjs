#!/usr/bin/env node
/**
 * Preview verification (Requirements 13.1, 17.8, 17.11, 18.9, 18.10).
 *
 * Usage:
 *   node scripts/verify-preview.mjs <preview-url> [--expect-live | --expect-disabled]
 *                                   [--check-rate-limit] [--limit N]
 *
 * Output is limited to check names, status codes and header names. Request and
 * response bodies and coordinates are never printed.
 * Request budget: 1 (headers) + 3 (route checks) + up to limit+1 with --check-rate-limit.
 */
import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const LIVE_PATH = "/api/live-check";
export const DEFAULT_LIMIT = 5;

/** Header names set by next.config.ts headers() (src/server/security-headers.ts). */
export const REQUIRED_HEADERS = [
  "content-security-policy",
  "strict-transport-security",
  "x-content-type-options",
  "x-frame-options",
  "referrer-policy",
];

/** Inline copy of the bundled Sample_Board in wire shape (src/sample/sample-board.ts). */
export const SAMPLE_WIRE_BOARD = {
  anchors: [
    { type: "Caregiver", label: "Caregiver 1 (Maninagar)", lon: 72.6083, lat: 22.9962, allowedMinutes: 20 },
    { type: "Caregiver", label: "Caregiver 2 (Satellite)", lon: 72.5276, lat: 23.0225, allowedMinutes: 20 },
    { type: "Hospital", label: "Hospital 1 (Sola)", lon: 72.5121, lat: 23.0735, allowedMinutes: 15 },
    { type: "Hospital", label: "Hospital 2 (Naranpura)", lon: 72.5547, lat: 23.0536, allowedMinutes: 15 },
    { type: "Office", label: "Office (Ashram Road)", lon: 72.5714, lat: 23.0395, allowedMinutes: 20 },
  ],
  homes: [
    { label: "Prahlad Nagar", lon: 72.5071, lat: 23.012 },
    { label: "Bopal", lon: 72.465, lat: 23.034 },
    { label: "Chandkheda", lon: 72.5855, lat: 23.112 },
  ],
};

/** Returns the normalized origin, or throws an Error with a coordinate-free message. */
export function validatePreviewUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("Preview URL is not a valid URL.");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error("Preview URL must use http or https.");
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  if (u.protocol === "http:" && !local) {
    throw new Error("Preview URL must use https unless the host is localhost.");
  }
  return u.origin;
}

export function parseArgs(argv) {
  const opts = { url: undefined, expect: "either", checkRateLimit: false, limit: DEFAULT_LIMIT };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--expect-live") opts.expect = "live";
    else if (a === "--expect-disabled") opts.expect = "disabled";
    else if (a === "--check-rate-limit") opts.checkRateLimit = true;
    else if (a === "--limit") {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 1 || n > 100) throw new Error("--limit must be an integer from 1 to 100.");
      opts.limit = n;
    } else if (a.startsWith("--")) throw new Error(`Unknown option ${a}.`);
    else if (opts.url === undefined) opts.url = a;
    else throw new Error("Only one preview URL is accepted.");
  }
  if (opts.url === undefined) throw new Error("Preview URL argument is required.");
  if (argv.includes("--expect-live") && argv.includes("--expect-disabled")) {
    throw new Error("Use only one of --expect-live and --expect-disabled.");
  }
  return opts;
}

async function jsonOrNull(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function post(fetchImpl, origin, body, key) {
  return fetchImpl(origin + LIVE_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": key },
    body,
    cache: "no-store",
  });
}

const result = (name, pass, detail) => ({ name, pass, detail });

export async function checkSecurityHeaders(fetchImpl, origin) {
  const res = await fetchImpl(origin + "/", { method: "GET", redirect: "manual" });
  const missing = REQUIRED_HEADERS.filter((h) => !res.headers.get(h));
  return result(
    "security headers on /",
    missing.length === 0,
    missing.length ? `missing: ${missing.join(", ")}` : `status ${res.status}`,
  );
}

export async function checkMethodNotAllowed(fetchImpl, origin) {
  const res = await fetchImpl(origin + LIVE_PATH, { method: "GET", cache: "no-store" });
  return result("GET /api/live-check returns 405", res.status === 405, `status ${res.status}`);
}

export async function checkBadBody(fetchImpl, origin, expect) {
  const res = await post(fetchImpl, origin, "{}", randomUUID());
  const body = await jsonOrNull(res);
  // The kill switch runs before validation, so a disabled deployment answers 503.
  const disabled = res.status === 503 && body?.code === "LIVE_ROUTING_DISABLED";
  const pass = expect === "disabled" ? disabled : expect === "live" ? res.status === 400 : res.status === 400 || disabled;
  return result("bad body returns 400", pass, `status ${res.status}${disabled ? " (routing disabled)" : ""}`);
}

/** Returns { check, mode } where mode is "live", "disabled" or "unknown". */
export async function checkValidBoard(fetchImpl, origin, expect) {
  const res = await post(fetchImpl, origin, JSON.stringify(SAMPLE_WIRE_BOARD), randomUUID());
  const body = await jsonOrNull(res);
  const name = "valid board response";
  if (res.status === 200) {
    const keys = body && typeof body === "object" ? Object.keys(body).sort().join(",") : "";
    const noStore = (res.headers.get("cache-control") ?? "").toLowerCase().includes("no-store");
    const pass = expect !== "disabled" && noStore && keys === "isolines,minutes";
    const why = [];
    if (expect === "disabled") why.push("expected disabled");
    if (!noStore) why.push("Cache-Control no-store missing");
    if (keys !== "isolines,minutes") why.push("unexpected response keys");
    return { check: result(name, pass, `status 200${why.length ? `; ${why.join("; ")}` : ""}`), mode: "live" };
  }
  if (res.status === 503 && body?.code === "LIVE_ROUTING_DISABLED") {
    return {
      check: result(name, expect !== "live", `status 503 LIVE_ROUTING_DISABLED${expect === "live" ? "; expected live" : ""}`),
      mode: "disabled",
    };
  }
  return { check: result(name, false, `status ${res.status}`), mode: "unknown" };
}

export async function checkRateLimit(fetchImpl, origin, limit) {
  let sent = 0;
  for (let i = 0; i < limit + 1; i++) {
    const res = await post(fetchImpl, origin, JSON.stringify(SAMPLE_WIRE_BOARD), randomUUID());
    sent++;
    if (res.status === 429) return result("hourly limit returns 429", true, `429 after ${sent} request(s)`);
    if (res.status !== 200) return result("hourly limit returns 429", false, `status ${res.status} after ${sent} request(s)`);
  }
  return result("hourly limit returns 429", false, `no 429 after ${sent} requests`);
}

export async function runChecks(opts, fetchImpl = fetch) {
  const origin = validatePreviewUrl(opts.url);
  const results = [];
  const attempt = async (name, fn) => {
    try {
      return await fn();
    } catch {
      return { check: result(name, false, "request failed"), mode: "unknown" };
    }
  };
  const simple = async (name, fn) => (await attempt(name, async () => ({ check: await fn() }))).check;

  results.push(await simple("security headers on /", () => checkSecurityHeaders(fetchImpl, origin)));
  results.push(await simple("GET /api/live-check returns 405", () => checkMethodNotAllowed(fetchImpl, origin)));
  results.push(await simple("bad body returns 400", () => checkBadBody(fetchImpl, origin, opts.expect)));
  const valid = await attempt("valid board response", () => checkValidBoard(fetchImpl, origin, opts.expect));
  results.push(valid.check);
  if (opts.checkRateLimit) {
    if (valid.mode === "live") {
      results.push(await simple("hourly limit returns 429", () => checkRateLimit(fetchImpl, origin, opts.limit)));
    } else {
      results.push(result("hourly limit returns 429", false, "requires live routing enabled"));
    }
  }
  return results;
}

export async function run(argv, fetchImpl = fetch, log = console.log) {
  let opts;
  try {
    opts = parseArgs(argv);
    validatePreviewUrl(opts.url);
  } catch (e) {
    log(`error: ${e.message}`);
    return 2;
  }
  const results = await runChecks(opts, fetchImpl);
  for (const r of results) log(`${r.pass ? "PASS" : "FAIL"}  ${r.name} (${r.detail})`);
  return results.every((r) => r.pass) ? 0 : 1;
}

/** True when this module is the entry point (robust on Windows paths). */
export function isMainModule(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  try {
    return realpathSync(fileURLToPath(metaUrl)) === realpathSync(argv1);
  } catch {
    return false;
  }
}

if (isMainModule(import.meta.url)) {
  run(process.argv.slice(2)).then(
    (code) => process.exit(code),
    () => process.exit(1),
  );
}
