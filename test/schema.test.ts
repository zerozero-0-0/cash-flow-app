import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as s from "../src/server/db/schema.ts";
import { openTestDb } from "./helpers/db.ts";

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

async function addIngestion(from: string, to: string, status: "accepted" | "held" = "accepted") {
  const [row] = await ctx.db
    .insert(s.ingestions)
    .values({
      status,
      body: "{}",
      bodySha256: "x",
      result: {},
      exportId: `${from}/${to}`,
      exportedAt: new Date(`${to}T21:00:00+09:00`),
      rangeFrom: from,
      rangeTo: to,
    })
    .returning();
  return row!.id;
}

async function addTransaction(
  ingestionId: number,
  values: { date: string; amount: number; excluded?: boolean; type?: "expense" | "income" },
) {
  const [account] = await ctx.db
    .insert(s.dimAccounts)
    .values({ institutionName: "みどり銀行", name: "普通" })
    .onConflictDoUpdate({
      target: [s.dimAccounts.institutionName, s.dimAccounts.name],
      set: { name: "普通" },
    })
    .returning();
  const [category] = await ctx.db
    .insert(s.dimCategories)
    .values({ category: "食費", subcategory: "食料品" })
    .onConflictDoUpdate({
      target: [s.dimCategories.category, s.dimCategories.subcategory],
      set: { category: "食費" },
    })
    .returning();
  const [row] = await ctx.db
    .insert(s.factTransactions)
    .values({
      ingestionId,
      contentHash: `${values.date}-${values.amount}`,
      seq: 1,
      accountId: account!.id,
      categoryId: category!.id,
      description: "架空ストア",
      type: "expense",
      ...values,
    })
    .returning();
  return row!.id;
}

const monthly = async () =>
  (
    await ctx.db.execute(
      sql`select month, amount::float8 as amount, source from v_monthly_categories order by month`,
    )
  ).rows;

const summary = (
  ingestionId: number,
  month: string,
  amount: number,
  type: "expense" | "income" = "expense",
) =>
  ctx.db
    .insert(s.factMonthlySummaries)
    .values({ month, type, category: "食費", amount, ingestionId });

describe("ingestions", () => {
  it("原本の変更と削除を拒む", async () => {
    await addIngestion("2026-12-01", "2026-12-20");
    await expect(
      ctx.db.update(s.ingestions).set({ rangeFrom: "2026-11-01" }),
    ).rejects.toMatchObject({
      cause: { message: expect.stringContaining("以外は変更できません") },
    });
    await expect(ctx.db.delete(s.ingestions)).rejects.toMatchObject({
      cause: { message: expect.stringContaining("削除できません") },
    });
    await ctx.db.update(s.ingestions).set({ result: { ok: true } });
  });
});

describe("v_monthly_categories", () => {
  it("保留中の受信は、受信済みの期間に数えない", async () => {
    const id = await addIngestion("2026-12-01", "2026-12-20", "held");
    await addTransaction(id, { date: "2026-12-10", amount: 300 });
    expect(await monthly()).toEqual([{ month: "2026-12", amount: 300, source: "partial" }]);
    await summary(id, "2026-12", 5000);
    expect(await monthly()).toEqual([{ month: "2026-12", amount: 5000, source: "summary" }]);
  });

  it("最終受信日より後の月は月次集計を使う", async () => {
    const id = await addIngestion("2026-11-01", "2026-11-20");
    await summary(id, "2026-12", 5000);
    expect(await monthly()).toEqual([{ month: "2026-12", amount: 5000, source: "summary" }]);
  });

  it("月次集計での代用は、支出と収入を別々に判定する", async () => {
    const id = await addIngestion("2026-10-15", "2026-12-20");
    await addTransaction(id, { date: "2026-10-25", amount: 300000, type: "income" });
    await summary(id, "2026-10", 9000);
    await summary(id, "2026-09", 280000, "income");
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
    const id = await addIngestion("2026-10-15", "2026-12-20");
    await addTransaction(id, { date: "2026-10-20", amount: 100 });
    await addTransaction(id, { date: "2026-11-20", amount: 200 });
    await addTransaction(id, { date: "2026-12-10", amount: 300 });
    await summary(id, "2026-09", 9000);
    await summary(id, "2026-10", 1000);
    await summary(id, "2026-11", 2000);

    expect(await monthly()).toEqual([
      { month: "2026-09", amount: 9000, source: "summary" },
      { month: "2026-10", amount: 1000, source: "summary" },
      { month: "2026-11", amount: 200, source: "detail" },
      { month: "2026-12", amount: 300, source: "detail" },
    ]);
  });

  it("複数回の受信範囲をつなげて判定し、途中に空きがあれば月次集計を使う", async () => {
    await addIngestion("2026-10-01", "2026-10-15");
    const id = await addIngestion("2026-10-16", "2026-11-10");
    await addIngestion("2026-11-20", "2026-12-20");
    await addTransaction(id, { date: "2026-10-20", amount: 100 });
    await addTransaction(id, { date: "2026-11-05", amount: 200 });
    await summary(id, "2026-11", 2000);

    expect(await monthly()).toEqual([
      { month: "2026-10", amount: 100, source: "detail" },
      { month: "2026-11", amount: 2000, source: "summary" },
    ]);
  });

  it("除外した明細は数えない", async () => {
    const id = await addIngestion("2026-12-01", "2026-12-20");
    await addTransaction(id, { date: "2026-12-01", amount: 100 });
    await addTransaction(id, { date: "2026-12-02", amount: 500, excluded: true });
    expect(await monthly()).toEqual([{ month: "2026-12", amount: 100, source: "detail" }]);
  });
});

describe("v_label_tree", () => {
  it("何階層あっても子孫を返す", async () => {
    let parentId: number | null = null;
    for (const name of ["旅行", "海外旅行", "台湾旅行"]) {
      const [row]: { id: number }[] = await ctx.db
        .insert(s.dimLabels)
        .values({ name, parentId, isDefined: true })
        .returning({ id: s.dimLabels.id });
      parentId = row!.id;
    }
    const { rows } = await ctx.db.execute(sql`
      select d.name from v_label_tree t
      join dim_labels a on a.id = t.ancestor_id
      join dim_labels d on d.id = t.descendant_id
      where a.name = '旅行' order by d.id
    `);
    expect(rows.map((row) => row.name)).toEqual(["旅行", "海外旅行", "台湾旅行"]);
  });
});
