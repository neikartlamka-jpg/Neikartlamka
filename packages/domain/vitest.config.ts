import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/index.ts"],
      reporter: ["text-summary", "text"],
      // phase1plan.md: the money and order rules stay at 90%+ coverage.
      thresholds: { lines: 90, statements: 90, functions: 90, branches: 90 },
    },
  },
});
