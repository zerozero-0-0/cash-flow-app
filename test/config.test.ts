import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readConfig } from "../src/server/config.ts";

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("DATABASE_URL", "postgres://example");
  vi.stubEnv("ACCESS_TEAM_DOMAIN", "example.cloudflareaccess.com");
  vi.stubEnv("ACCESS_RECEIVE_AUDIENCE", "receive-app");
  vi.stubEnv("ACCESS_MUSE_CLIENT_ID", "muse.access");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const production = {
  databaseUrl: "postgres://example",
  hostname: "0.0.0.0",
  access: {
    issuer: "https://example.cloudflareaccess.com",
    audience: "receive-app",
    clientId: "muse.access",
  },
};

it("開発環境なら認証なしで、この端末からしかつながらない", () => {
  vi.stubEnv("NODE_ENV", "development");
  expect(readConfig()).toEqual({
    databaseUrl: "postgres://example",
    hostname: "127.0.0.1",
    access: null,
  });
});

it.each(["production", "Development", "", undefined])("NODE_ENVが%sなら認証あり", (value) => {
  vi.stubEnv("NODE_ENV", value);
  expect(readConfig()).toEqual(production);
});

it.each(["DATABASE_URL", "ACCESS_TEAM_DOMAIN", "ACCESS_RECEIVE_AUDIENCE", "ACCESS_MUSE_CLIENT_ID"])(
  "%sがなければ起動しない",
  (name) => {
    vi.stubEnv(name, "");
    expect(readConfig).toThrow(name);
  },
);
