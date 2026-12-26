import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openTestDb } from "./helpers/db.ts";
import { addIngestion, addSummary } from "./helpers/rows.ts";

let ctx: Awaited<ReturnType<typeof openTestDb>>;
beforeAll(async () => {
  ctx = await openTestDb();
});
beforeEach(async () => {
  await ctx.reset();
});
afterAll(async () => {
  await ctx.close();
});

it("月次集計は、月・収支・カテゴリごとに1件だけ保存できる", async () => {
  const id = await addIngestion(ctx.db, "2026-12-01", "2026-12-20");
  await addSummary(ctx.db, id, "2026-11", 1000);
  await addSummary(ctx.db, id, "2026-11", 1000, "income");
  await expect(addSummary(ctx.db, id, "2026-11", 2000)).rejects.toMatchObject({
    cause: { constraint: "fact_monthly_summaries_month_type_category_pk" },
  });
});
