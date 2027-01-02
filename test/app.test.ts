import { sql } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../src/server/app.ts";
import { openTestDb } from "./helpers/db.ts";
import { payload, transaction } from "./helpers/payload.ts";

let testDb: Awaited<ReturnType<typeof openTestDb>>;
beforeAll(async () => {
  testDb = await openTestDb();
});
beforeEach(async () => {
  await testDb.reset();
});
afterAll(async () => {
  await testDb.close();
});

const allow: MiddlewareHandler = (_, next) => next();
const deny: MiddlewareHandler = async (context) => context.json({}, 401);

const post = async (body: string | Uint8Array<ArrayBuffer>, requireMuse = allow) => {
  const response = await createApp(testDb.db, {
    requireMuse,
    requireOwner: deny,
  }).request("/api/exports", {
    method: "POST",
    body,
  });
  return { status: response.status, json: await response.json() };
};

const savedBodies = async () =>
  (await testDb.db.execute(sql`select body from raw_exports`)).rows.map((row) => row.body);

it("届いた本文を取り込み、結果を返す", async () => {
  const body = JSON.stringify(payload());
  expect(await post(body)).toEqual({
    status: 200,
    json: {
      status: "accepted",
      result: { keptTransactionIds: [], missingTransactionIds: [] },
    },
  });
  expect(await savedBodies()).toEqual([body]);
});

it("認証を通らなければ、何も保存しない", async () => {
  expect((await post(JSON.stringify(payload()), deny)).status).toBe(401);
  expect(await savedBodies()).toEqual([]);
});

it("問題があれば422で、直すところを返す", async () => {
  expect(await post(JSON.stringify({ ...payload(), export_id: "" }))).toMatchObject({
    status: 422,
    json: { status: "rejected", result: { problems: [{ path: "export_id" }] } },
  });
});

it("保留中のものが再び届いたら202を返す", async () => {
  await post(JSON.stringify(payload()));
  await testDb.db.execute(sql`update raw_exports set status = 'held'`);
  expect(await post(JSON.stringify(payload()))).toMatchObject({
    status: 202,
    json: { status: "held" },
  });
});

it("UTF-8として読めない本文は、置き換えて保存せずに400を返す", async () => {
  expect((await post(new Uint8Array([0xff]))).status).toBe(400);
  expect(await savedBodies()).toEqual([]);
});

it("先頭にBOMがある本文は、届いたまま保存して拒否する", async () => {
  const body = `\uFEFF${JSON.stringify(payload())}`;
  expect((await post(body)).status).toBe(422);
  expect(await savedBodies()).toEqual([body]);
});

it("10MBを超える本文は、保存せずに413を返す", async () => {
  expect((await post("a".repeat(10 * 1024 * 1024 + 1))).status).toBe(413);
  expect(await savedBodies()).toEqual([]);
});

it("サーバーの失敗は500を返し、明細の内容を返事にもログにも出さない", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await testDb.db.execute(sql`alter table transactions add constraint fail check (amount = 0)`);
  try {
    const response = await post(
      JSON.stringify(payload({ transactions: [transaction({ description: "架空食堂" })] })),
    );
    expect(response).toEqual({ status: 500, json: { error: "サーバーでエラーが起きました" } });
    const logged = log.mock.calls.join("\n");
    expect(logged).toContain("23514 fail");
    expect(logged).not.toContain("架空食堂");
  } finally {
    log.mockRestore();
    await testDb.db.execute(sql`alter table transactions drop constraint fail`);
  }
});

const getMonthlyExpenses = (requireOwner: MiddlewareHandler) =>
  createApp(testDb.db, { requireMuse: deny, requireOwner }).request(
    "/api/monthly-expenses/2026-12",
  );

it("本人には、月の支出を返す", async () => {
  await post(
    JSON.stringify(payload({ transactions: [transaction({ date: "2026-12-16", amount: 1800 })] })),
  );
  const response = await getMonthlyExpenses(allow);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ categories: [{ amount: 1800 }] });
});

it("本人でなければ、月の支出を返さない", async () => {
  expect((await getMonthlyExpenses(deny)).status).toBe(401);
});
