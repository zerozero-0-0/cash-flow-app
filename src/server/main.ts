import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { readConfig } from "./config.ts";
import { connect } from "./db/client.ts";

const config = readConfig();
const { db, close } = connect(config.databaseUrl);
const app = createApp({ db, auth: config.auth });

const server = serve(
  { fetch: app.fetch, hostname: config.hostname, port: config.port },
  ({ address, port }) => console.log(`http://${address}:${port} で待ち受けています`),
);

// Dockerは停止の合図から10秒で強制終了するため、その前に残った接続を切る
const FORCE_CLOSE_MS = 8000;
const shutdown = () => {
  setTimeout(() => {
    if ("closeAllConnections" in server) server.closeAllConnections();
  }, FORCE_CLOSE_MS).unref();
  server.close(async () => {
    await close();
    process.exit(0);
  });
};
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
