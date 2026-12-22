import { sql } from "drizzle-orm";
import { errors, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/server/app.ts";
import { createGuards } from "../src/server/auth.ts";
import { type AuthConfig, readConfig } from "../src/server/config.ts";
import { describeError } from "../src/server/errors.ts";
import { openTestDb } from "./helpers/db.ts";
import { payload, tx } from "./helpers/payload.ts";
import { Hono } from "hono";

const auth: AuthConfig = {
  mode: "access",
  issuer: "https://example.cloudflareaccess.com",
  siteAudience: "site-aud",
  allowedEmail: "me@example.com",
  ingestAudience: "ingest-aud",
  ingestClientId: "muse.access",
};
const trusted = await generateKeyPair("RS256");
const stranger = await generateKeyPair("RS256");
const keys = async () => trusted.publicKey;

type TokenOptions = { aud?: string; iss?: string; exp?: string; key?: CryptoKey };
const token = (claims: JWTPayload, options: TokenOptions = {}) =>
  new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(options.iss ?? auth.issuer)
    .setAudience(options.aud ?? "ingest-aud")
    .setExpirationTime(options.exp ?? "5m")
    .sign(options.key ?? trusted.privateKey);

let ctx: Awaited<ReturnType<typeof openTestDb>>;
beforeAll(async () => {
  ctx = await openTestDb();
});
beforeEach(async () => {
  await ctx.reset();
});
afterAll(async () => {
  await ctx.close();
});

const muse = { common_name: "muse.access" };
async function post(body: BodyInit, jwt?: string) {
  const app = createApp({ db: ctx.db, auth, keys });
  return app.request("/api/ingest", {
    method: "POST",
    body,
    headers: jwt ? { "Cf-Access-Jwt-Assertion": jwt } : {},
  });
}

const body = () => JSON.stringify(payload({ exported_at: "2026-12-20T21:00:00+09:00" }));

describe("POST /api/ingest", () => {
  it("Museのトークンなら取り込む", async () => {
    const response = await post(body(), await token(muse));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ status: "accepted", duplicate: false });
  });

  it("保留は202、拒否は422で返す", async () => {
    const jwt = await token(muse);
    const held = payload({ transactions: [tx({ amount: -1 })] });
    expect((await post(JSON.stringify(held), jwt)).status).toBe(202);
    expect((await post("{", jwt)).status).toBe(422);
  });

  it("UTF-8でない本文と、大きすぎる本文を断る", async () => {
    const jwt = await token(muse);
    expect((await post(new Uint8Array([0x82, 0xa0]), jwt)).status).toBe(400);
    expect((await post(new Uint8Array(10 * 1024 * 1024 + 1), jwt)).status).toBe(413);
  });

  it("トークンがなければ断る", async () => {
    expect((await post(body())).status).toBe(401);
  });

  it.each<[string, JWTPayload, TokenOptions, number]>([
    ["閲覧用アプリのトークン", muse, { aud: "site-aud" }, 401],
    ["別のチームのトークン", muse, { iss: "https://evil.cloudflareaccess.com" }, 401],
    ["期限切れ", muse, { exp: "-1m" }, 401],
    ["署名が違う", muse, { key: stranger.privateKey }, 401],
    ["別のService Token", { common_name: "other.access" }, {}, 403],
    ["本人のメール", { email: "me@example.com" }, {}, 403],
  ])("%sは断る", async (_name, claims, options, status) => {
    const response = await post(body(), await token(claims, options));
    expect(response.status).toBe(status);
  });
});

const visit = async (claims: JWTPayload) => {
  const app = new Hono().get("/", createGuards(auth, keys).site, (c) => c.text("ok"));
  const jwt = await token(claims, { aud: "site-aud" });
  return (await app.request("/", { headers: { "Cf-Access-Jwt-Assertion": jwt } })).status;
};

describe("障害時", () => {
  const postWithKeys = async (failure: Error) =>
    createApp({ db: ctx.db, auth, keys: () => Promise.reject(failure) }).request("/api/ingest", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": await token(muse) },
    });

  it("公開鍵を取得できなければ、401ではなく500を返して記録する", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await postWithKeys(new errors.JOSEError("Expected 200 OK"));
    expect(response.status).toBe(500);
    // 画面をビルドしていないと、静的配信の警告も出る
    expect(log).toHaveBeenCalledWith(expect.stringContaining("Accessの公開鍵を取得できません"));
    log.mockRestore();
  });

  it("知らない鍵で署名されたトークンは401", async () => {
    expect((await postWithKeys(new errors.JWKSNoMatchingKey())).status).toBe(401);
  });

  it("DBの失敗をログに残すとき、パラメータを出さない", async () => {
    const error = await ctx.db
      .execute(sql`select ${"架空旅館の明細"}::int`)
      .catch((e: unknown) => e);
    const text = describeError(error);
    expect(text).toContain("22P02");
    expect(text).not.toContain("架空旅館");
  });

  it("使用中の接続が切れても、プロセスを落とさず次の処理を続ける", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await ctx.db
      .transaction(async (t) => {
        const { rows } = await t.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
        await ctx.db.execute(sql`select pg_terminate_backend(${rows[0]!.pid})`);
        await new Promise((resolve) => setTimeout(resolve, 50));
      })
      .catch(() => {});
    expect((await ctx.db.execute(sql`select 1`)).rowCount).toBe(1);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe("readConfig", () => {
  const access = {
    DATABASE_URL: "postgres://example",
    AUTH_MODE: "access",
    ACCESS_TEAM_DOMAIN: "example.cloudflareaccess.com",
    ACCESS_SITE_AUD: "a",
    ACCESS_INGEST_AUD: "b",
    ACCESS_ALLOWED_EMAIL: "Me@example.com",
    ACCESS_INGEST_CLIENT_ID: "muse.access",
  };
  const read = (env: Record<string, string>) => {
    for (const key of Object.keys(access)) vi.stubEnv(key, undefined);
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    return readConfig();
  };
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("認証なしのときは、自分の端末だけで待ち受ける", () => {
    expect(read({ ...access, AUTH_MODE: "none" }).hostname).toBe("127.0.0.1");
    expect(read(access)).toMatchObject({
      hostname: "0.0.0.0",
      auth: { issuer: "https://example.cloudflareaccess.com", allowedEmail: "me@example.com" },
    });
  });

  it.each<[string, Record<string, string>, string]>([
    ["AUTH_MODEの未設定", { DATABASE_URL: "x" }, "AUTH_MODE"],
    ["知らないAUTH_MODE", { ...access, AUTH_MODE: "off" }, "AUTH_MODE"],
    ["不正なドメイン", { ...access, ACCESS_TEAM_DOMAIN: "https://example.com" }, "TEAM_DOMAIN"],
    ["同じaud", { ...access, ACCESS_INGEST_AUD: "a" }, "別のアプリ"],
    ["メールの欠落", { ...access, ACCESS_ALLOWED_EMAIL: "" }, "ACCESS_ALLOWED_EMAIL"],
  ])("%sでは起動しない", (_name, env, message) => {
    expect(() => read(env)).toThrow(message);
  });
});

describe("閲覧側の認証", () => {
  it("本人のメールだけを通す", async () => {
    expect(await visit({ email: "Me@Example.com" })).toBe(200);
    expect(await visit({ email: "other@example.com" })).toBe(403);
    expect(await visit(muse)).toBe(403);
  });
});

it("/healthz はDBにつながることを確かめる", async () => {
  const response = await createApp({ db: ctx.db, auth, keys }).request("/healthz");
  expect(response.status).toBe(200);
});
