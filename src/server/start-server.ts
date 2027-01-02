import { serve } from "@hono/node-server";
import type { MiddlewareHandler } from "hono";
import { createApp } from "./app.ts";
import { connect } from "./db/client.ts";
import { requireEnv } from "./env.ts";

const port = 8787;

/** 開発用（main.dev.ts）と本番用（main.ts）に共通の、起動と停止 */
export function startServer(hostname: string, requireMuse: MiddlewareHandler) {
  const { db, close } = connect(requireEnv("DATABASE_URL"));
  const server = serve({ fetch: createApp(db, requireMuse).fetch, hostname, port }, () =>
    console.log(`http://${hostname}:${port} で起動しました`),
  );

  // 取り込みの途中で止まらないよう、処理中のリクエストが終わってからDBを切る
  const stop = () => server.close(() => close());
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
