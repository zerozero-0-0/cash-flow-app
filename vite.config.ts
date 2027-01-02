import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "src/web",
  plugins: [react()],
  build: { outDir: "../../dist/web", emptyOutDir: true },
  // 開発中は画面とAPIが別のサーバーなので、APIへのリクエストを転送する
  server: { proxy: { "/api": "http://127.0.0.1:8787" } },
});
