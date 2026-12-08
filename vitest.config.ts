import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Two projects: jsdom for component tests (*.test.tsx, src/client), node for everything else.
export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      {
        plugins: [react()],
        test: {
          name: "component",
          environment: "jsdom",
          include: ["src/client/**/*.test.{ts,tsx}", "app/**/*.test.{ts,tsx}", "src/**/*.test.tsx"],
          setupFiles: ["./vitest.setup.ts"],
        },
      },
      {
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
