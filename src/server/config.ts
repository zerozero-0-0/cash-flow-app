import { requireEnv } from "./env.ts";

/** 環境変数を読む。足りない値があれば、起動させずに止める */
export function readConfig() {
  const databaseUrl = requireEnv("DATABASE_URL");
  // 認証を外すのは開発環境だけ。ほかの端末からつながらないようにもする
  if (process.env.NODE_ENV === "development") {
    return { databaseUrl, hostname: "127.0.0.1", access: null };
  }
  return {
    databaseUrl,
    hostname: "0.0.0.0",
    access: {
      issuer: `https://${requireEnv("ACCESS_TEAM_DOMAIN")}`,
      audience: requireEnv("ACCESS_RECEIVE_AUDIENCE"),
      clientId: requireEnv("ACCESS_MUSE_CLIENT_ID"),
    },
  };
}
