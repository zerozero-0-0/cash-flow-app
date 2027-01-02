import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readConfig } from "../src/server/config.ts";

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "postgres://example");
  vi.stubEnv("PORT", undefined);
  vi.stubEnv("AUTH_MODE", "access");
  vi.stubEnv("ACCESS_TEAM_DOMAIN", "example.cloudflareaccess.com");
  vi.stubEnv("ACCESS_RECEIVE_AUDIENCE", "receive-app");
  vi.stubEnv("ACCESS_MUSE_CLIENT_ID", "muse.access");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

it("Accessの設定を読む", () => {
  expect(readConfig()).toEqual({
    databaseUrl: "postgres://example",
    port: 8787,
    hostname: "0.0.0.0",
    access: {
      issuer: "https://example.cloudflareaccess.com",
      audience: "receive-app",
      clientId: "muse.access",
    },
  });
});

it("認証なしなら、この端末からしかつながらない", () => {
  vi.stubEnv("AUTH_MODE", "none");
  expect(readConfig()).toMatchObject({ hostname: "127.0.0.1", access: null });
});

it.each([
  ["DATABASE_URL", ""],
  ["PORT", "abc"],
  ["AUTH_MODE", ""],
  ["AUTH_MODE", "None"],
  ["ACCESS_TEAM_DOMAIN", "https://example.cloudflareaccess.com"],
  ["ACCESS_TEAM_DOMAIN", "example.cloudflareaccess.com/"],
  ["ACCESS_RECEIVE_AUDIENCE", ""],
  ["ACCESS_MUSE_CLIENT_ID", ""],
])("%sが「%s」なら起動しない", (name, value) => {
  vi.stubEnv(name, value);
  expect(readConfig).toThrow(name);
});
