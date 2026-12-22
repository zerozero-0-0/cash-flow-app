import { requireEnv } from "./env.ts";

export type AuthConfig =
  | { mode: "none" }
  | {
      mode: "access";
      /** https://<チーム名>.cloudflareaccess.com */
      issuer: string;
      siteAudience: string;
      allowedEmail: string;
      ingestAudience: string;
      ingestClientId: string;
    };

export type Config = {
  databaseUrl: string;
  hostname: string;
  port: number;
  auth: AuthConfig;
};

function readAuth(): AuthConfig {
  const mode = requireEnv("AUTH_MODE");
  if (mode === "none") return { mode };
  if (mode !== "access") throw new Error("AUTH_MODE は access か none を指定してください");
  const domain = requireEnv("ACCESS_TEAM_DOMAIN");
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(domain)) {
    throw new Error("ACCESS_TEAM_DOMAIN は <チーム名>.cloudflareaccess.com の形で指定してください");
  }
  const siteAudience = requireEnv("ACCESS_SITE_AUD");
  const ingestAudience = requireEnv("ACCESS_INGEST_AUD");
  if (siteAudience === ingestAudience) {
    throw new Error("ACCESS_SITE_AUD と ACCESS_INGEST_AUD には別のアプリの値を指定してください");
  }
  return {
    mode,
    issuer: `https://${domain}`,
    siteAudience,
    allowedEmail: requireEnv("ACCESS_ALLOWED_EMAIL").toLowerCase(),
    ingestAudience,
    ingestClientId: requireEnv("ACCESS_INGEST_CLIENT_ID"),
  };
}

export function readConfig(): Config {
  const auth = readAuth();
  const port = Number(process.env.PORT ?? 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT が不正です");
  return {
    databaseUrl: requireEnv("DATABASE_URL"),
    // 認証なしで動かすときは、ほかの端末から見えないようにする
    hostname: auth.mode === "none" ? "127.0.0.1" : "0.0.0.0",
    port,
    auth,
  };
}
