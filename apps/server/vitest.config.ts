import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Postgres tests share one throwaway database, so test files run one after another.
    fileParallelism: false,
    testTimeout: 15000,
  },
});
