import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openTestDb } from "./helpers/db.ts";
import { addRawExport, addTransaction } from "./helpers/rows.ts";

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

it("同じIDの明細は2つ保存できない", async () => {
  const rawExportId = await addRawExport(testDb.db, "2026-12-01", "2026-12-20");
  const transaction = {
    id: "00000000-0000-5000-8000-000000000001",
    date: "2026-12-10",
    amount: 500,
  };
  await addTransaction(testDb.db, rawExportId, transaction);
  await expect(addTransaction(testDb.db, rawExportId, transaction)).rejects.toMatchObject({
    cause: { constraint: "transactions_pkey" },
  });
});

it("included_transactionsは口座とカテゴリの名前を付け、除外した明細を含まない", async () => {
  const rawExportId = await addRawExport(testDb.db, "2026-12-01", "2026-12-20");
  await addTransaction(testDb.db, rawExportId, { date: "2026-12-01", amount: 100 });
  await addTransaction(testDb.db, rawExportId, {
    date: "2026-12-02",
    amount: 500,
    isExcluded: true,
  });
  const { rows } = await testDb.db.execute(sql`
    select month, amount::int, category, subcategory, institution_name, account_name
    from included_transactions
  `);
  expect(rows).toEqual([
    {
      month: "2026-12",
      amount: 100,
      category: "食費",
      subcategory: "食料品",
      institution_name: "みどり銀行",
      account_name: "普通",
    },
  ]);
});
