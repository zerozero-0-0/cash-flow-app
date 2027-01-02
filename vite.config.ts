import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "src/frontend",
  plugins: [react()],
  // EChartsだけで350kBほどあり、既定の500kBの警告が毎回出るので、上限を上げる
  build: { outDir: "../../dist/frontend", emptyOutDir: true, chunkSizeWarningLimit: 1000 },
  // 開発中は画面とAPIが別のサーバーなので、APIへのリクエストを転送する
  server: { proxy: { "/api": "http://127.0.0.1:8787" } },
});
