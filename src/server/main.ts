import { serve } from "@hono/node-server";
import { createMiddleware } from "hono/factory";
import { createApp } from "./app.ts";
import { readConfig } from "./config.ts";
import { connect } from "./db/client.ts";
import { requireServiceToken } from "./require-service-token.ts";

const port = 8787;
const { databaseUrl, hostname, access } = readConfig();
const { db, close } = connect(databaseUrl);
const requireMuse = access ? requireServiceToken(access) : createMiddleware((_, next) => next());

const server = serve({ fetch: createApp(db, requireMuse).fetch, hostname, port }, () =>
  console.log(`http://${hostname}:${port} で起動しました${access ? "" : "（認証なし）"}`),
);

// 取り込みの途中で止まらないよう、処理中のリクエストが終わってからDBを切る
const stop = () => server.close(() => close());
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
