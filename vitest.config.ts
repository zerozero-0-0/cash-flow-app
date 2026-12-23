import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

// 接続先はコードに書かず、.envから読む。CIでは環境変数で渡す
if (existsSync(".env")) process.loadEnvFile(".env");

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // 全テストが1つのDBを共有するため、ファイルを並列に走らせない
    fileParallelism: false,
  },
});
