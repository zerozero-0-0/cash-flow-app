import { fileURLToPath } from "node:url";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { sql } from "drizzle-orm";
import type { JWTVerifyGetKey } from "jose";
import { createApi } from "./api.ts";
import { createGuards } from "./auth.ts";
import type { AuthConfig } from "./config.ts";
import type { Db } from "./db/client.ts";
import { describeError } from "./errors.ts";
import { ingest } from "./ingest/ingest.ts";

const WEB_ROOT = fileURLToPath(new URL("../../dist/web", import.meta.url));
const MAX_BODY_BYTES = 10 * 1024 * 1024;
const HTTP_STATUS = { accepted: 200, held: 202, rejected: 422 } as const;

type Options = { db: Db; auth: AuthConfig; keys?: JWTVerifyGetKey };

export function createApp({ db, auth, keys }: Options) {
  const guards = createGuards(auth, keys);
  const app = new Hono();

  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", "data:"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        frameAncestors: ["'none'"],
        formAction: ["'none'"],
      },
      referrerPolicy: "no-referrer",
    }),
  );
  app.use("/api/*", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });
  app.onError((error, c) => {
    if (error instanceof HTTPException) return c.json({ error: error.message }, error.status);
    console.error(describeError(error));
    return c.json({ error: "サーバーでエラーが起きました" }, 500);
  });

  // コンテナの死活監視用。Accessを通らないため署名は求めず、データも返さない
  app.get("/healthz", async (c) => {
    await db.execute(sql`select 1`);
    return c.json({ ok: true });
  });

  app.post(
    "/api/ingest",
    guards.ingest,
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json({ error: "データが大きすぎます（上限10MB）" }, 413),
    }),
    async (c) => {
      let body: string;
      try {
        body = new TextDecoder("utf-8", { fatal: true }).decode(await c.req.arrayBuffer());
      } catch {
        return c.json({ error: "UTF-8として読めません" }, 400);
      }
      const response = await ingest(db, body);
      return c.json(response, HTTP_STATUS[response.status]);
    },
  );

  // /api/ingest は上で応答を返すため、ここには来ない
  app.use("*", guards.site);
  app.route("/api", createApi(db));
  app.all("/api/*", (c) => c.json({ error: "見つかりません" }, 404));
  app.use(
    "*",
    serveStatic({
      root: WEB_ROOT,
      onFound: (_path, c) => {
        // assetsは内容が変わると名前も変わる。HTMLは、更新後に消えたファイルを指さないよう毎回確かめる
        const isAsset = c.req.path.startsWith("/assets/");
        c.header("Cache-Control", isAsset ? "private, max-age=31536000, immutable" : "no-cache");
      },
    }),
  );

  return app;
}
