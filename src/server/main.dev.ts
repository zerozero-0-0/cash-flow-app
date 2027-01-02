// 開発用の起動。認証しないので、ほかの端末からつながらないようにする
import { createMiddleware } from "hono/factory";
import { startServer } from "./start-server.ts";

const allowAll = createMiddleware((_, next) => next());

startServer("127.0.0.1", { requireMuse: allowAll, requireOwner: allowAll });
