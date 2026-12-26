import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb } from "./helpers/db.ts";
import { addIngestion, addSummary, addTransaction } from "./helpers/rows.ts";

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

const monthly = async () =>
  (
    await ctx.db.execute(
      sql`select month, amount::float8 as amount, source from v_monthly_categories order by month`,
    )
  ).rows;

describe("v_monthly_categories", () => {
  it("保留中の受信は、受信済みの期間に数えない", async () => {
    const id = await addIngestion(ctx.db, "2026-12-01", "2026-12-20", { status: "held" });
    await addTransaction(ctx.db, id, { date: "2026-12-10", amount: 300 });
    expect(await monthly()).toEqual([{ month: "2026-12", amount: 300, source: "partial" }]);
    await addSummary(ctx.db, id, "2026-12", 5000);
    expect(await monthly()).toEqual([{ month: "2026-12", amount: 5000, source: "summary" }]);
  });

  it("最終受信日より後の月は月次集計を使う", async () => {
    const id = await addIngestion(ctx.db, "2026-11-01", "2026-11-20");
    await addSummary(ctx.db, id, "2026-12", 5000);
    expect(await monthly()).toEqual([{ month: "2026-12", amount: 5000, source: "summary" }]);
  });

  it("月次集計での代用は、支出と収入を別々に判定する", async () => {
    const id = await addIngestion(ctx.db, "2026-10-15", "2026-12-20");
    await addTransaction(ctx.db, id, { date: "2026-10-25", amount: 300000, type: "income" });
    await addSummary(ctx.db, id, "2026-10", 9000);
    await addSummary(ctx.db, id, "2026-09", 280000, "income");
    const { rows } = await ctx.db.execute(sql`
      select month, type, amount::float8 as amount, source
      from v_monthly_categories order by month, type
    `);
    expect(rows).toEqual([
      { month: "2026-09", type: "income", amount: 280000, source: "summary" },
      { month: "2026-10", type: "expense", amount: 9000, source: "summary" },
      { month: "2026-10", type: "income", amount: 300000, source: "partial" },
    ]);
  });

  it("明細が揃った月は明細、揃わない月は月次集計を使う", async () => {
    const id = await addIngestion(ctx.db, "2026-10-15", "2026-12-20");
    await addTransaction(ctx.db, id, { date: "2026-10-20", amount: 100 });
    await addTransaction(ctx.db, id, { date: "2026-11-20", amount: 200 });
    await addTransaction(ctx.db, id, { date: "2026-12-10", amount: 300 });
    await addSummary(ctx.db, id, "2026-09", 9000);
    await addSummary(ctx.db, id, "2026-10", 1000);
    await addSummary(ctx.db, id, "2026-11", 2000);

    expect(await monthly()).toEqual([
      { month: "2026-09", amount: 9000, source: "summary" },
      { month: "2026-10", amount: 1000, source: "summary" },
      { month: "2026-11", amount: 200, source: "detail" },
      { month: "2026-12", amount: 300, source: "detail" },
    ]);
  });

  it("複数回の受信範囲をつなげて判定し、途中に空きがあれば月次集計を使う", async () => {
    await addIngestion(ctx.db, "2026-10-01", "2026-10-15");
    const id = await addIngestion(ctx.db, "2026-10-16", "2026-11-10");
    await addIngestion(ctx.db, "2026-11-20", "2026-12-20");
    await addTransaction(ctx.db, id, { date: "2026-10-20", amount: 100 });
    await addTransaction(ctx.db, id, { date: "2026-11-05", amount: 200 });
    await addSummary(ctx.db, id, "2026-11", 2000);

    expect(await monthly()).toEqual([
      { month: "2026-10", amount: 100, source: "detail" },
      { month: "2026-11", amount: 2000, source: "summary" },
    ]);
  });
});
