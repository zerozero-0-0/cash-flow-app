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

const shutdown = () => {
  server.close(async () => {
    await close();
    process.exit(0);
  });
};
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
