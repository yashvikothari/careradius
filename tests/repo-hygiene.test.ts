import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const EXCLUDED_DIRS = new Set(["node_modules", ".next", ".amplify", "poc", ".git", ".kiro"]);
const SOURCE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|json|jsonc|env|md)$/;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (EXCLUDED_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** Source files to scan: app/, src/, and root-level config files. */
function sourceFiles(): string[] {
  const files: string[] = [];
  for (const d of ["app", "src"]) {
    const p = join(root, d);
    if (existsSync(p)) walk(p, files);
  }
  for (const name of readdirSync(root)) {
    const full = join(root, name);
    if (statSync(full).isFile() && name !== "package-lock.json" && (SOURCE_EXT.test(name) || name.startsWith(".env"))) {
      files.push(full);
    }
  }
  return files.filter((f) => !f.endsWith(".test.ts") && !f.endsWith(".test.tsx"));
}

const read = (p: string) => readFileSync(p, "utf8");

describe("repository hygiene", () => {
  it("package.json has no Bedrock, LLM, or ML packages", () => {
    const pkg = JSON.parse(read(join(root, "package.json")));
    const names = Object.keys({
      ...pkg.dependencies,
      ...pkg.devDependencies,
      ...pkg.optionalDependencies,
      ...pkg.peerDependencies,
    });
    const banned = [
      /bedrock/i,
      /^openai$/i,
      /^@anthropic-ai\//i,
      /^anthropic$/i,
      /langchain/i,
      /llama/i,
      /^@google\/generative-ai$/i,
      /^@huggingface\//i,
      /tensorflow/i,
      /^@tensorflow\//i,
      /^onnxruntime/i,
      /^brain\.js$/i,
      /^ml-/i,
      /^@xenova\//i,
      /^ai$/i,
      /^@ai-sdk\//i,
      /^cohere-ai$/i,
    ];
    const offenders = names.filter((n) => banned.some((re) => re.test(n)));
    expect(offenders).toEqual([]);
  });

  it(".gitignore lists poc/output/, .secrets/, .env*, and /.amplify/", () => {
    const lines = read(join(root, ".gitignore"))
      .split(/\r?\n/)
      .map((l) => l.trim());
    for (const entry of ["poc/output/", ".secrets/", ".env*", "/.amplify/"]) {
      expect(lines, `missing ${entry}`).toContain(entry);
    }
  });

  it("no NEXT_PUBLIC_* variable name or value holds a secret", () => {
    const secretName = /(SECRET|PASSWORD|PASSWD|PRIVATE|TOKEN|ACCESS_?KEY|API_?KEY|CREDENTIAL)/i;
    const awsKey = new RegExp("(AKIA|ASIA)[0-9A-Z]{16}");
    const decl = /NEXT_PUBLIC_[A-Z0-9_]+/g;
    const offenders: string[] = [];
    for (const file of sourceFiles()) {
      const lines = read(file).split(/\r?\n/);
      lines.forEach((line, i) => {
        const names = line.match(decl) ?? [];
        for (const n of names) {
          if (secretName.test(n)) offenders.push(`${relative(root, file)}:${i + 1} name ${n}`);
        }
        if (names.length > 0 && awsKey.test(line)) {
          offenders.push(`${relative(root, file)}:${i + 1} value`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it("no AWS access key pattern appears in source", () => {
    const awsKey = new RegExp("\\b(AKIA|ASIA)[0-9A-Z]{16}\\b");
    const secretKeyAssign = /aws_secret_access_key\s*[=:]\s*['"]?[A-Za-z0-9/+=]{40}/i;
    const offenders: string[] = [];
    for (const file of sourceFiles()) {
      const text = read(file);
      if (awsKey.test(text) || secretKeyAssign.test(text)) offenders.push(relative(root, file));
    }
    expect(offenders).toEqual([]);
  });

  it("has no ampx dependency and no amplify/backend.ts", () => {
    const pkg = JSON.parse(read(join(root, "package.json")));
    const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies });
    expect(names.filter((n) => /ampx|^@aws-amplify\/backend/.test(n))).toEqual([]);
    const scripts = Object.values<string>(pkg.scripts ?? {});
    expect(scripts.filter((s) => /\bampx\b/.test(s))).toEqual([]);
    expect(existsSync(join(root, "amplify", "backend.ts"))).toBe(false);
  });
});
