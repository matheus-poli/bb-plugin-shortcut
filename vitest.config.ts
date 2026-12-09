import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["server/**/*.test.ts", "lib/**/*.test.ts", "*.test.ts"], testTimeout: 30_000 },
});
