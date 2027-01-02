import { Hono } from "hono";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import { expect, it } from "vitest";
import { requireServiceToken } from "../src/server/require-service-token.ts";

const settings = {
  issuer: "https://example.cloudflareaccess.com",
  audience: "receive-app",
  clientId: "muse.access",
};
const cloudflare = await generateKeyPair("RS256");
const previous = await generateKeyPair("RS256");
const stranger = await generateKeyPair("RS256");
// Cloudflareは鍵を更新するとき、しばらく新旧の両方を公開する
const publicKeys = createLocalJWKSet({
  keys: [
    { ...(await exportJWK(cloudflare.publicKey)), kid: "current", alg: "RS256" },
    { ...(await exportJWK(previous.publicKey)), kid: "previous", alg: "RS256" },
  ],
});

type Options = {
  issuer?: string;
  audience?: string | string[];
  key?: CryptoKey;
  kid?: string;
};
const sign = (claims: JWTPayload, options: Options = {}) =>
  new SignJWT({ exp: Math.floor(Date.now() / 1000) + 300, ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "kid" in options ? options.kid : "current" })
    .setIssuer(options.issuer ?? settings.issuer)
    .setAudience(options.audience ?? [settings.audience])
    .sign(options.key ?? cloudflare.privateKey);

const request = async (signedToken?: string, getPublicKey = publicKeys) => {
  const app = new Hono();
  app.get("/", requireServiceToken(settings, getPublicKey), (context) => context.text("通過"));
  const headers = signedToken ? { "Cf-Access-Jwt-Assertion": signedToken } : undefined;
  return (await app.request("/", { headers })).status;
};

const muse = { common_name: "muse.access" };

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

const unavailable = async () => {
  throw new Error("取得できません");
};

it("許可したService Tokenなら通す", async () => {
  expect(await request(await sign(muse))).toBe(200);
});

it("署名がないか、読めなければ401", async () => {
  expect(await request()).toBe(401);
  expect(await request("abc")).toBe(401);
});

it.each<[string, Options]>([
  ["別のアプリ向けの署名", { audience: "other-app" }],
  ["別のチームの署名", { issuer: "https://other.cloudflareaccess.com" }],
  ["Cloudflareのものでない鍵の署名", { key: stranger.privateKey }],
  ["知らない鍵の番号", { kid: "unknown" }],
  ["鍵の番号がない署名", { kid: undefined }],
])("%sは401", async (_, options) => {
  expect(await request(await sign(muse, options))).toBe(401);
});

it.each<[string, number | undefined]>([
  ["期限切れの署名", 1],
  ["期限のない署名", undefined],
])("%sは401", async (_, exp) => {
  expect(await request(await sign({ ...muse, exp }))).toBe(401);
});

it("署名のないトークンは401", async () => {
  const claims = { ...muse, iss: settings.issuer, aud: settings.audience, exp: 9_999_999_999 };
  expect(await request(`${encode({ alg: "none" })}.${encode(claims)}.`)).toBe(401);
});

it.each<[string, JWTPayload]>([
  ["別のService Token", { common_name: "other.access" }],
  ["画面にログインした本人", { email: "me@example.com" }],
])("%sは403", async (_, claims) => {
  expect(await request(await sign(claims))).toBe(403);
});

it("公開鍵を取得できなければ500", async () => {
  expect(await request(await sign(muse), unavailable as never)).toBe(500);
});
