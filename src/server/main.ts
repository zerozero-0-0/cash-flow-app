// 本番用の起動。必ず認証する
import { requireEnv } from "./env.ts";
import { requireAccess } from "./require-access.ts";
import { startServer } from "./start-server.ts";

const issuer = `https://${requireEnv("ACCESS_TEAM_DOMAIN")}`;
const museClientId = requireEnv("ACCESS_MUSE_CLIENT_ID");
const ownerEmail = requireEnv("ACCESS_OWNER_EMAIL");

startServer("0.0.0.0", {
  requireMuse: requireAccess({
    issuer,
    audience: requireEnv("ACCESS_RECEIVE_AUDIENCE"),
    // Service Tokenで通ったときは、common_nameにClient IDが入る
    isAllowed: (payload) => payload.common_name === museClientId,
  }),
  requireOwner: requireAccess({
    issuer,
    audience: requireEnv("ACCESS_SITE_AUDIENCE"),
    // 人がログインして通ったときは、emailに本人のメールアドレスが入る
    isAllowed: (payload) => payload.email === ownerEmail,
  }),
});
