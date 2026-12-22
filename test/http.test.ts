import { generateKeyPair, type JWTPayload, SignJWT } from "jose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { createGuards } from "../src/server/auth.ts";
import type { AuthConfig } from "../src/server/config.ts";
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
