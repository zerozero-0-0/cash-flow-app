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
