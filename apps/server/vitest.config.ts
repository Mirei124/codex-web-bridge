import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { maxWorkers: Math.max(1, Math.min(3, Math.floor(availableParallelism() / 2))) },
});
