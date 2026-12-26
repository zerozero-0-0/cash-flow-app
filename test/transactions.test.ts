import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openTestDb } from "./helpers/db.ts";
import { addIngestion, addTransaction } from "./helpers/rows.ts";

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

it("同じ内容の明細は、何件目かが違うときだけ複数保存できる", async () => {
  const id = await addIngestion(ctx.db, "2026-12-01", "2026-12-20");
  const add = (occurrenceNo: number) =>
    addTransaction(ctx.db, id, { date: "2026-12-10", amount: 500, occurrenceNo });
  await add(1);
  await add(2);
  await expect(add(2)).rejects.toMatchObject({ cause: { constraint: "fact_transactions_key" } });
});

it("v_transactionsは口座とカテゴリの名前を付け、除外した明細を含まない", async () => {
  const id = await addIngestion(ctx.db, "2026-12-01", "2026-12-20");
  await addTransaction(ctx.db, id, { date: "2026-12-01", amount: 100 });
  await addTransaction(ctx.db, id, { date: "2026-12-02", amount: 500, excluded: true });
  const { rows } = await ctx.db.execute(
    sql`select month, amount::int, category, subcategory, institution_name, account_name from v_transactions`,
  );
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
