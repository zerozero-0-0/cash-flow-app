import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openTestDb } from "./helpers/db.ts";
import { addEvent, addRawExport, addTransaction } from "./helpers/rows.ts";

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

it("同じ名前のイベントは2つ作れない", async () => {
  await addEvent(testDb.db, "京都旅行", "旅行");
  await expect(addEvent(testDb.db, "京都旅行", "旅行")).rejects.toMatchObject({
    cause: { constraint: "events_name_key" },
  });
});

it("イベントとその確かさは、両方あるか両方ないかのどちらか", async () => {
  const rawExportId = await addRawExport(testDb.db, "2026-12-01", "2026-12-20");
  const eventId = await addEvent(testDb.db, "京都旅行", "旅行");
  const transaction = { date: "2026-12-10", amount: 500, eventId };
  await expect(addTransaction(testDb.db, rawExportId, transaction)).rejects.toMatchObject({
    cause: { constraint: "transactions_event_check" },
  });
  await expect(
    addTransaction(testDb.db, rawExportId, {
      ...transaction,
      eventId: null,
      eventReviewStatus: "auto",
    }),
  ).rejects.toMatchObject({ cause: { constraint: "transactions_event_check" } });
  await addTransaction(testDb.db, rawExportId, { ...transaction, eventReviewStatus: "auto" });
});

it("included_transactionsは、1回の旅行でも旅行全体でも合計でき、イベントのない明細も残す", async () => {
  const rawExportId = await addRawExport(testDb.db, "2026-12-01", "2026-12-20");
  const kyoto = await addEvent(testDb.db, "京都旅行", "旅行");
  const taiwan = await addEvent(testDb.db, "台湾旅行", "旅行");
  const add = (amount: number, eventId?: number) =>
    addTransaction(testDb.db, rawExportId, {
      date: "2026-12-10",
      amount,
      ...(eventId && { eventId, eventReviewStatus: "auto" }),
    });
  await add(100, kyoto);
  await add(200, kyoto);
  await add(4000, taiwan);
  await add(50000);
  const { rows } = await testDb.db.execute(sql`
    select
      sum(amount) filter (where event_name = '京都旅行')::int as kyoto,
      sum(amount) filter (where event_kind = '旅行')::int as travel,
      sum(amount)::int as total
    from included_transactions
  `);
  expect(rows).toEqual([{ kyoto: 300, travel: 4300, total: 54300 }]);
});
