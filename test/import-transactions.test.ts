import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { importTransactions } from "../src/server/import/transactions.ts";
import type { ExportPayload } from "../src/shared/export-payload.ts";
import { transactionIds } from "../src/shared/transaction-id.ts";
import { openTestDb } from "./helpers/db.ts";
import { transaction } from "./helpers/payload.ts";
import { addEvent, addRawExport } from "./helpers/rows.ts";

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

async function receive(from: string, to: string, transactions: ExportPayload["transactions"]) {
  const rawExportId = await addRawExport(testDb.db, from, to, { exportId: randomUUID() });
  await importTransactions(testDb.db, rawExportId, { range: { from, to }, transactions });
}

const descriptions = async () =>
  (
    await testDb.db.execute(sql`select description from transactions order by date, description`)
  ).rows.map((row) => row.description);

it("明細の全項目を保存する", async () => {
  await receive("2026-12-01", "2026-12-20", [transaction({ is_excluded: true })]);
  const { rows } = await testDb.db.execute(sql`
    select
      transactions.id, raw_export_id::int, date::text, institution_name, accounts.name as account_name,
      description, amount::int, type, category, subcategory, is_excluded, event_id, is_event_confirmed
    from transactions
    join accounts on accounts.id = account_id
    join categories on categories.id = category_id
  `);
  expect(rows).toEqual([
    {
      ...transaction({ is_excluded: true }),
      raw_export_id: 1,
      event_id: null,
      is_event_confirmed: false,
    },
  ]);
});

it("受信した期間だけを、受信した内容に合わせる", async () => {
  await receive("2026-11-01", "2026-12-31", [
    transaction({ date: "2026-11-30", description: "期間より前" }),
    transaction({ date: "2026-12-01", description: "初日に消えた" }),
    transaction({ date: "2026-12-10", description: "残る" }),
    transaction({ date: "2026-12-20", description: "末日に消えた" }),
    transaction({ date: "2026-12-21", description: "期間より後" }),
  ]);
  await receive("2026-12-01", "2026-12-20", [
    transaction({ date: "2026-12-10", description: "残る" }),
    transaction({ date: "2026-12-15", description: "増えた" }),
  ]);
  expect(await descriptions()).toEqual(["期間より前", "残る", "増えた", "期間より後"]);
});

it("同じ明細が再び届いたら、カテゴリと除外を更新し、イベントは残す", async () => {
  await receive("2026-12-01", "2026-12-20", [transaction()]);
  const eventId = await addEvent(testDb.db, "京都旅行", "旅行");
  await testDb.db.execute(
    sql`update transactions set event_id = ${eventId}, is_event_confirmed = true`,
  );
  await receive("2026-12-01", "2026-12-20", [
    transaction({ category: "交際費", subcategory: "飲み会", is_excluded: true }),
  ]);
  const { rows } = await testDb.db.execute(sql`
    select raw_export_id::int, category, subcategory, is_excluded, event_id::int, is_event_confirmed
    from transactions join categories on categories.id = category_id
  `);
  expect(rows).toEqual([
    {
      raw_export_id: 2,
      category: "交際費",
      subcategory: "飲み会",
      is_excluded: true,
      event_id: eventId,
      is_event_confirmed: true,
    },
  ]);
});

it("内容が同じ明細も、2件とも保存する", async () => {
  const [first, second] = transactionIds([transaction(), transaction()]);
  await receive("2026-12-01", "2026-12-20", [
    transaction({ id: first }),
    transaction({ id: second }),
  ]);
  expect(await descriptions()).toEqual(["架空食堂", "架空食堂"]);
});

it("明細が0件の期間は、空にする", async () => {
  await receive("2026-12-01", "2026-12-20", [transaction()]);
  await receive("2026-12-01", "2026-12-20", []);
  expect(await descriptions()).toEqual([]);
});
