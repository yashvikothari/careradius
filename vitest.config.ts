import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const serverOnlyStub = fileURLToPath(new URL("./tests/server-only-stub.ts", import.meta.url));

// Two projects: jsdom for component tests (*.test.tsx, src/client), node for everything else.
export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      {
        plugins: [react()],
        resolve: { alias: { "server-only": serverOnlyStub } },
        test: {
          name: "component",
          environment: "jsdom",
          testTimeout: 15000,
          include: ["src/client/**/*.test.{ts,tsx}", "app/**/*.test.{ts,tsx}", "src/**/*.test.tsx"],
          setupFiles: ["./vitest.setup.ts"],
        },
      },
      {
        resolve: { alias: { "server-only": serverOnlyStub } },
        test: {
          name: "server",
          environment: "node",
          include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
          exclude: ["src/client/**", "node_modules/**"],
        },
      },
    ],
  },
});

