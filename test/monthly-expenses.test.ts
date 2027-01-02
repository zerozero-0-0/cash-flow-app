import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import * as schema from "../src/server/db/schema.ts";
import { readMonthlyExpenses } from "../src/server/query/monthly-expenses.ts";
import { openTestDb } from "./helpers/db.ts";
import { addMfMonthlyTotal, addRawExport, addTransaction } from "./helpers/rows.ts";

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

it("その月の支出だけを、カテゴリごとに合計し、大きい順に返す", async () => {
  const { db } = testDb;
  const rawExportId = await addRawExport(db, "2026-11-01", "2026-12-31");
  const [transport] = await db
    .insert(schema.categories)
    .values({ category: "交通費", subcategory: "電車" })
    .returning();
  await addTransaction(db, rawExportId, { date: "2026-12-01", amount: 1000 });
  await addTransaction(db, rawExportId, { date: "2026-12-31", amount: 500 });
  await addTransaction(db, rawExportId, {
    date: "2026-12-10",
    amount: 900,
    categoryId: transport!.id,
  });
  await addTransaction(db, rawExportId, { date: "2026-12-25", amount: 9000, type: "income" });
  await addTransaction(db, rawExportId, { date: "2026-11-30", amount: 7000 });

  expect(await readMonthlyExpenses(db, "2026-12")).toEqual({
    source: "detail",
    categories: [
      { category: "食費", amount: 1500 },
      { category: "交通費", amount: 900 },
    ],
  });
});

it("明細がない古い月は、MFの月次集計を返す", async () => {
  const { db } = testDb;
  const rawExportId = await addRawExport(db, "2026-12-01", "2026-12-31");
  await addMfMonthlyTotal(db, rawExportId, "2026-06", 42000);

  expect(await readMonthlyExpenses(db, "2026-06")).toEqual({
    source: "summary",
    categories: [{ category: "食費", amount: 42000 }],
  });
});

it("支出の行が1つもない月は空を返す", async () => {
  expect(await readMonthlyExpenses(testDb.db, "2026-12")).toEqual({
    source: null,
    categories: [],
  });
});
