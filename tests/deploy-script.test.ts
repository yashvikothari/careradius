// Validates: Requirements 18.5, 18.6, 18.7
import { describe, expect, it, vi } from "vitest";
// @ts-expect-error plain .mjs script without type declarations
import * as deploy from "../scripts/deploy.mjs";

type Call = [string, string[]];

function setup(opts: { failOn?: string; isTTY?: boolean; answer?: boolean; nodeVersion?: string } = {}) {
  const calls: Call[] = [];
  const runCommand = vi.fn(async (cmd: string, args: string[]) => {
    calls.push([cmd, args]);
    const key = args.join(" ");
    return opts.failOn && key.includes(opts.failOn) ? 1 : 0;
  });
  const confirm = vi.fn(async () => opts.answer ?? false);
  const deps = {
    runCommand,
    confirm,
    nodeVersion: opts.nodeVersion ?? "22.12.0",
    isTTY: opts.isTTY ?? false,
    log: vi.fn(),
    logError: vi.fn(),
  };
  return { calls, runCommand, confirm, deps };
}

describe("deploy script", () => {
  it("does not execute main on import", () => {
    expect(typeof deploy.run).toBe("function");
    expect(typeof deploy.parseArgs).toBe("function");
    expect(deploy.isMainModule("file:///nonexistent/other.mjs", "/some/other.js")).toBe(false);
  });

  it("defaults to preview and runs app list, build, deploy in order", async () => {
    const { calls, deps } = setup();
    expect(await deploy.run([], deps)).toBe(0);
    expect(calls).toEqual([
      ["aws", ["amplifygen3", "app", "list"]],
      ["npm", ["run", "build"]],
      ["aws", ["amplifygen3", "deploy", "-e", "preview"]],
    ]);
  });

  it("refuses production without confirmation in non-TTY and runs nothing", async () => {
    const { calls, deps } = setup({ isTTY: false });
    expect(await deploy.run(["-e", "production"], deps)).toBe(1);
    expect(calls).toHaveLength(0);
  });

  it("allows production with --confirm-production", async () => {
    const { calls, deps, confirm } = setup({ isTTY: false });
    expect(await deploy.run(["-e", "production", "--confirm-production"], deps)).toBe(0);
    expect(confirm).not.toHaveBeenCalled();
    expect(calls[2]).toEqual(["aws", ["amplifygen3", "deploy", "-e", "production"]]);
  });

  it("proceeds on TTY only when the prompt is accepted", async () => {
    const yes = setup({ isTTY: true, answer: true });
    expect(await deploy.run(["-e", "production"], yes.deps)).toBe(0);
    expect(yes.confirm).toHaveBeenCalledOnce();

    const no = setup({ isTTY: true, answer: false });
    expect(await deploy.run(["-e", "production"], no.deps)).toBe(1);
    expect(no.calls).toHaveLength(0);
  });

  it("promptConfirm accepts only typing 'production'", async () => {
    const { Readable, Writable } = await import("node:stream");
    const ask = async (answer: string) => {
      const stdin = process.stdin;
      const stdout = process.stdout;
      const input = Readable.from([answer + "\n"]);
      const output = new Writable({ write: (_c, _e, cb) => cb() });
      Object.defineProperty(process, "stdin", { value: input, configurable: true });
      Object.defineProperty(process, "stdout", { value: output, configurable: true });
      try {
        return await deploy.promptConfirm("? ");
      } finally {
        Object.defineProperty(process, "stdin", { value: stdin, configurable: true });
        Object.defineProperty(process, "stdout", { value: stdout, configurable: true });
      }
    };
    expect(await ask("production")).toBe(true);
    expect(await ask("yes")).toBe(false);
  });

  it("stops before deploy when build fails", async () => {
    const { calls, deps } = setup({ failOn: "run build" });
    expect(await deploy.run([], deps)).toBe(1);
    expect(calls.map((c) => c[1].join(" "))).toEqual(["amplifygen3 app list", "run build"]);
  });

  it("stops before build when credential check fails", async () => {
    const { calls, deps } = setup({ failOn: "app list" });
    expect(await deploy.run([], deps)).toBe(1);
    expect(calls).toHaveLength(1);
  });

  it("stops before any command on old Node", async () => {
    for (const v of ["22.11.9", "20.0.0", "v18.19.0"]) {
      const { calls, deps } = setup({ nodeVersion: v });
      expect(await deploy.run([], deps)).toBe(1);
      expect(calls).toHaveLength(0);
    }
    expect(deploy.checkNodeVersion("22.12.0")).toBe(true);
    expect(deploy.checkNodeVersion("v23.0.0")).toBe(true);
  });

  it("returns exit 2 for invalid env names and unknown flags", async () => {
    for (const argv of [["-e", "bad name"], ["-e", "-x"], ["-e"], ["--env=a;b"], ["--bogus"], ["-e", ""]]) {
      const { calls, deps } = setup();
      expect(await deploy.run(argv, deps)).toBe(2);
      expect(calls).toHaveLength(0);
    }
  });
});
