import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb } from "./helpers/db.ts";
import { addRawExport, addMfMonthlyTotal, addTransaction } from "./helpers/rows.ts";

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

it("月次集計は、月・収支・カテゴリごとに1件だけ保存できる", async () => {
  const rawExportId = await addRawExport(testDb.db, "2026-12-01", "2026-12-20");
  await addMfMonthlyTotal(testDb.db, rawExportId, "2026-11", 1000);
  await addMfMonthlyTotal(testDb.db, rawExportId, "2026-11", 1000, "income");
  await expect(addMfMonthlyTotal(testDb.db, rawExportId, "2026-11", 2000)).rejects.toMatchObject({
    cause: { constraint: "mf_monthly_totals_month_type_category_pk" },
  });
});

const monthly = async () =>
  (
    await testDb.db.execute(
      sql`select month, amount::float8 as amount, source from monthly_category_totals order by month`,
    )
  ).rows;

describe("monthly_category_totals", () => {
  it("月の初日から明細がある月は明細、それより古い月は月次集計を使う", async () => {
    const rawExportId = await addRawExport(testDb.db, "2026-10-15", "2026-12-20");
    await addTransaction(testDb.db, rawExportId, { date: "2026-10-20", amount: 100 });
    await addTransaction(testDb.db, rawExportId, { date: "2026-11-20", amount: 200 });
    await addTransaction(testDb.db, rawExportId, { date: "2026-12-10", amount: 300 });
    await addMfMonthlyTotal(testDb.db, rawExportId, "2026-09", 9000);
    await addMfMonthlyTotal(testDb.db, rawExportId, "2026-10", 1000);
    await addMfMonthlyTotal(testDb.db, rawExportId, "2026-11", 2000);

    expect(await monthly()).toEqual([
      { month: "2026-09", amount: 9000, source: "summary" },
      { month: "2026-10", amount: 1000, source: "summary" },
      { month: "2026-11", amount: 200, source: "detail" },
      { month: "2026-12", amount: 300, source: "detail" },
    ]);
  });

  it("境目は採用した受信のうち一番古い日で決まり、保留中の受信では動かない", async () => {
    await addRawExport(testDb.db, "2026-09-01", "2026-12-20", { status: "held" });
    const rawExportId = await addRawExport(testDb.db, "2026-11-01", "2026-11-30");
    await addRawExport(testDb.db, "2026-12-01", "2026-12-20");
    await addTransaction(testDb.db, rawExportId, { date: "2026-11-01", amount: 200 });
    await addMfMonthlyTotal(testDb.db, rawExportId, "2026-10", 1000);
    await addMfMonthlyTotal(testDb.db, rawExportId, "2026-11", 2000);

    expect(await monthly()).toEqual([
      { month: "2026-10", amount: 1000, source: "summary" },
      { month: "2026-11", amount: 200, source: "detail" },
    ]);
  });

  it("明細を使う月は、除外した明細を含まず、支出と収入を分けて合計する", async () => {
    const rawExportId = await addRawExport(testDb.db, "2026-12-01", "2026-12-20");
    const add = (amount: number, type: "expense" | "income", isExcluded = false) =>
      addTransaction(testDb.db, rawExportId, { date: "2026-12-10", amount, type, isExcluded });
    await add(100, "expense");
    await add(200, "expense");
    await add(5000, "expense", true);
    await add(70000, "income");

    const { rows } = await testDb.db.execute(sql`
      select type, amount::int from monthly_category_totals order by type
    `);
    expect(rows).toEqual([
      { type: "expense", amount: 300 },
      { type: "income", amount: 70000 },
    ]);
  });
});
