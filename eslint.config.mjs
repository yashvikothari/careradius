import babelParser from "@babel/eslint-parser";

// The parser uses inline Babel options (no babel config file) so Next.js keeps its SWC compiler.
// typescript-eslint is not used because it does not yet support TypeScript 7.
// .ts files get no JSX plugin, so generic arrows such as `<T>(v: T) => v` parse as TypeScript.
const parserOptionsFor = (plugins) => ({
  requireConfigFile: false,
  babelOptions: {
    babelrc: false,
    configFile: false,
    parserOpts: { plugins },
  },
});

// Guest entry must stay free of server, AWS, Turf and persistence code (Requirements 15.7, 20.1).
// Persistence and Turf are allowed only through dynamic import(), which this rule does not flag.
const guestRestrictedPatterns = [
  {
    group: ["@aws-amplifygen3/*"],
    message: "Guest entry must not import Amplify Gen 3 packages. Load persistence lazily with import().",
  },
  { group: ["@aws-sdk/*"], message: "Guest entry must not import the AWS SDK." },
  { group: ["@turf/*"], message: "Guest entry must not statically import Turf. Use a dynamic import()." },
  {
    group: ["**/server", "**/server/*", "src/server", "src/server/*", "@/server", "@/server/*"],
    message: "Guest entry must not import src/server.",
  },
  {
    group: [
      "**/persistence",
      "**/persistence/*",
      "src/persistence",
      "src/persistence/*",
      "@/persistence",
      "@/persistence/*",
    ],
    message: "Guest entry must not statically import src/persistence. Use a dynamic import().",
  },
];

export default [
  { ignores: [".next/**", ".amplify/**", "node_modules/**", "poc/**", "next-env.d.ts"] },
  {
    files: ["**/*.ts"],
    languageOptions: {
      parser: babelParser,
      parserOptions: parserOptionsFor(["typescript"]),
      sourceType: "module",
    },
  },
  {
    files: ["**/*.tsx"],
    languageOptions: {
      parser: babelParser,
      parserOptions: parserOptionsFor(["jsx", "typescript"]),
      sourceType: "module",
    },
  },
  {
    files: ["app/page.tsx", "src/client/**/*.{ts,tsx}"],
    ignores: ["src/client/**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: guestRestrictedPatterns }],
    },
  },
];
