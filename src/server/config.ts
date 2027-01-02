import { requireEnv } from "./env.ts";

/** 環境変数を読む。足りない値や形の違う値があれば、起動させずに止める */
export function readConfig() {
  const port = Number(process.env.PORT ?? 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT が不正です");
  const access = readAccess();
  return {
    databaseUrl: requireEnv("DATABASE_URL"),
    port,
    // 認証なしで動かすときは、ほかの端末からつながらないようにする
    hostname: access ? "0.0.0.0" : "127.0.0.1",
    access,
  };
}

/** Cloudflare Accessの設定。手元で認証なしで動かすときはnull */
function readAccess() {
  const mode = requireEnv("AUTH_MODE");
  if (mode === "none") return null;
  // 書き間違いで認証が外れないよう、noneとaccess以外は認めない
  if (mode !== "access") throw new Error("AUTH_MODE は access か none にしてください");

  const teamDomain = requireEnv("ACCESS_TEAM_DOMAIN");
  // https://や末尾の/が付くと、正しい署名も通らなくなる
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(teamDomain)) {
    throw new Error("ACCESS_TEAM_DOMAIN は <チーム名>.cloudflareaccess.com の形にしてください");
  }
  return {
    issuer: `https://${teamDomain}`,
    audience: requireEnv("ACCESS_RECEIVE_AUDIENCE"),
    clientId: requireEnv("ACCESS_MUSE_CLIENT_ID"),
  };
}
