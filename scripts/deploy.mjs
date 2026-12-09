#!/usr/bin/env node
// Deploy preflight: Node version, AWS credentials, build, then Amplify deploy.
// Usage: node scripts/deploy.mjs [-e <env>] [--confirm-production]
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const MIN_NODE = [22, 12, 0];
export const DEFAULT_ENV = "preview";
const ENV_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;

/** Parse argv (without node and script). Returns { env, confirmProduction, error? }. */
export function parseArgs(argv) {
  const result = { env: DEFAULT_ENV, confirmProduction: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--confirm-production") {
      result.confirmProduction = true;
    } else if (arg === "-e" || arg === "--env") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("-")) {
        return { ...result, error: `${arg} requires an environment name` };
      }
      result.env = value;
      i++;
    } else if (arg.startsWith("--env=")) {
      result.env = arg.slice("--env=".length);
    } else {
      return { ...result, error: `Unknown argument: ${arg}` };
    }
  }
  if (!ENV_NAME.test(result.env)) {
    return { ...result, error: "Invalid environment name" };
  }
  return result;
}

/** True when `version` (e.g. "22.12.0" or "v22.12.0") is >= 22.12.0. */
export function checkNodeVersion(version) {
  const parts = String(version)
    .replace(/^v/, "")
    .split(".")
    .map((p) => Number.parseInt(p, 10));
  for (let i = 0; i < MIN_NODE.length; i++) {
    const got = Number.isFinite(parts[i]) ? parts[i] : 0;
    if (got > MIN_NODE[i]) return true;
    if (got < MIN_NODE[i]) return false;
  }
  return true;
}

/**
 * Default command runner. Args are passed as arrays, without a shell.
 * On Windows, npm is a .cmd file that needs a shell; its args are fixed.
 * Resolves to the exit code (non-zero on spawn failure).
 */
export function runCommand(command, args) {
  return new Promise((resolve) => {
    const useShell = process.platform === "win32" && command === "npm";
    const child = spawn(command, args, { stdio: "inherit", shell: useShell });
    child.on("error", () => resolve(1));
    child.on("close", (code) => resolve(code ?? 1));
  });
}

/** Default interactive confirmation: user must type the environment name. */
export function promptConfirm(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim().toLowerCase() === "production");
    });
  });
}

/**
 * Run the preflight and deploy. Returns the process exit code.
 * Deps are injectable for tests.
 */
export async function run(argv, deps = {}) {
  const {
    runCommand: exec = runCommand,
    confirm = promptConfirm,
    nodeVersion = process.versions.node,
    isTTY = Boolean(process.stdin.isTTY && process.stdout.isTTY),
    log = (msg) => console.log(msg),
    logError = (msg) => console.error(msg),
  } = deps;

  const parsed = parseArgs(argv);
  if (parsed.error) {
    logError(`deploy: ${parsed.error}`);
    logError("Usage: node scripts/deploy.mjs [-e <env>] [--confirm-production]");
    return 2;
  }
  const { env, confirmProduction } = parsed;

  if (!checkNodeVersion(nodeVersion)) {
    logError(`deploy: Node >= ${MIN_NODE.slice(0, 2).join(".")} is required (found ${nodeVersion}).`);
    return 1;
  }

  if (env === "production" && !confirmProduction) {
    if (!isTTY) {
      logError("deploy: refusing to deploy to production without --confirm-production (non-interactive).");
      return 1;
    }
    const ok = await confirm('Deploy to PRODUCTION? Type "production" to confirm: ');
    if (!ok) {
      logError("deploy: production deploy not confirmed.");
      return 1;
    }
  }

  log("deploy: checking AWS credentials...");
  if ((await exec("aws", ["amplifygen3", "app", "list"])) !== 0) {
    logError("deploy: AWS credential check failed (aws amplifygen3 app list).");
    return 1;
  }

  log("deploy: building...");
  if ((await exec("npm", ["run", "build"])) !== 0) {
    logError("deploy: build failed.");
    return 1;
  }

  log(`deploy: deploying to ${env}...`);
  if ((await exec("aws", ["amplifygen3", "deploy", "-e", env])) !== 0) {
    logError("deploy: deploy failed.");
    return 1;
  }

  log(`deploy: done (${env}).`);
  return 0;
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
