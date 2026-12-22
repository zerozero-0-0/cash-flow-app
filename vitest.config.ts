import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // 全テストが1つのDBを共有するため、ファイルを並列に走らせない
    fileParallelism: false,
  },
});
