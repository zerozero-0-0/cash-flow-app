import { Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Db } from "./db/client.ts";
import { describeError } from "./describe-error.ts";
import { receiveExport } from "./import/receive-export.ts";

/** 明細は1か月に数十件なので、普通は1MBにも届かない */
const MAX_BODY_BYTES = 10 * 1024 * 1024;
const HTTP_STATUS = { accepted: 200, held: 202, rejected: 422 } as const;

/** requireMuseは、Museからのリクエストだけを通す認証 */
export function createApp(db: Db, requireMuse: MiddlewareHandler) {
  const app = new Hono();

  app.onError((error, context) => {
    console.error(describeError(error));
    return context.json({ error: "サーバーでエラーが起きました" }, 500);
  });

  app.post(
    "/api/exports",
    requireMuse,
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (context) => context.json({ error: "本文が大きすぎます（上限10MB）" }, 413),
    }),
    async (context) => {
      const bytes = await context.req.arrayBuffer();
      let body: string;
      try {
        // 既定のままだと、読めない文字は置き換わり、先頭のBOMは消えて、届いたものと違う原本が残る
        body = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
      } catch {
        return context.json({ error: "UTF-8として読めません" }, 400);
      }
      const received = await receiveExport(db, body);
      return context.json(received, HTTP_STATUS[received.status]);
    },
  );

  return app;
}
