import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    testTimeout: 15_000,
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html", "lcov"],
      // Count every source file, not just the ones a test happens to import
      include: ["src/**"],
      // Floors, not targets: raise them as coverage improves, never lower them
      thresholds: {
        statements: 82,
        branches: 74,
        functions: 82,
        lines: 82,
        // Checked on the folders' combined totals, not file by file
        "src/{transport,cache}/**": {
          statements: 98,
          branches: 96,
          functions: 98,
          lines: 100,
        },
      },
    },
  },
});
