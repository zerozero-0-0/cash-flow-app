import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import * as s from "../src/server/db/schema.ts";
import { openTestDb } from "./helpers/db.ts";
import { addIngestion } from "./helpers/rows.ts";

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

it("分析文は、1回の受信につき1件だけ保存できる", async () => {
  const ingestionId = await addIngestion(ctx.db, "2026-12-01", "2026-12-20");
  const add = () =>
    ctx.db.insert(s.analyses).values({
      ingestionId,
      periodFrom: "2026-12-14",
      periodTo: "2026-12-20",
      markdown: "架空の分析",
    });
  await add();
  await expect(add()).rejects.toMatchObject({
    cause: { constraint: "analyses_ingestion_id_key" },
  });
});
