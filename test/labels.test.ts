import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import * as s from "../src/server/db/schema.ts";
import { openTestDb } from "./helpers/db.ts";
import { addIngestion, addLabel, addTransaction } from "./helpers/rows.ts";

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

it("1明細に複数のラベルを付けられ、同じラベルは2回付けられない", async () => {
  const ingestionId = await addIngestion(ctx.db, "2026-12-01", "2026-12-20");
  const transactionId = await addTransaction(ctx.db, ingestionId, {
    date: "2026-12-10",
    amount: 500,
  });
  const attach = (labelId: number) =>
    ctx.db.insert(s.bridgeTransactionLabels).values({ transactionId, labelId, status: "auto" });
  const kyoto = await addLabel(ctx.db, "京都旅行");
  await attach(kyoto);
  await attach(await addLabel(ctx.db, "友人"));
  await expect(attach(kyoto)).rejects.toMatchObject({
    cause: { constraint: "bridge_transaction_labels_transaction_id_label_id_pk" },
  });
});

it("v_label_treeは、何階層あっても自分と子孫を返す", async () => {
  const travel = await addLabel(ctx.db, "旅行");
  const abroad = await addLabel(ctx.db, "海外旅行", travel);
  const taiwan = await addLabel(ctx.db, "台湾旅行", abroad);
  await addLabel(ctx.db, "友人");
  const { rows } = await ctx.db.execute(sql`
    select descendant_id::int as id from v_label_tree where ancestor_id = ${travel} order by 1
  `);
  expect(rows.map((row) => row.id)).toEqual([travel, abroad, taiwan]);
});
