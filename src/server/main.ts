// 本番用の起動。必ず認証する
import { requireEnv } from "./env.ts";
import { requireServiceToken } from "./require-service-token.ts";
import { startServer } from "./start-server.ts";

const requireMuse = requireServiceToken({
  issuer: `https://${requireEnv("ACCESS_TEAM_DOMAIN")}`,
  audience: requireEnv("ACCESS_RECEIVE_AUDIENCE"),
  clientId: requireEnv("ACCESS_MUSE_CLIENT_ID"),
});

startServer("0.0.0.0", requireMuse);
