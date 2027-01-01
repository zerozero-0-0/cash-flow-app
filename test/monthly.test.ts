import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openTestDb } from "./helpers/db.ts";
import { addRawExport, addMfMonthlyTotal } from "./helpers/rows.ts";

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
