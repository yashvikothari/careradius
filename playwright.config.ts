import { defineConfig } from "@playwright/test";

// Browser checks live in e2e/ and run with `npm run test:e2e`. Vitest does not pick them up.
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3100";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.spec.ts",
  use: { baseURL },
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : { command: "npx next dev -p 3100", url: baseURL, reuseExistingServer: true, timeout: 120_000 },
});
