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

const add = (status: "accepted" | "rejected") =>
  addIngestion(ctx.db, "2026-12-01", "2026-12-20", { status });

it("同じexport_idは、拒否されたものを除いて1件だけ保存できる", async () => {
  await add("rejected");
  await add("accepted");
  await expect(add("accepted")).rejects.toMatchObject({
    cause: { constraint: "ingestions_export_id_key" },
  });
});

it("拒否した受信は、書き出し日時や期間がなくても保存できる", async () => {
  const unknown = { exportId: null, exportedAt: null, rangeFrom: null, rangeTo: null };
  const save = (status: "accepted" | "rejected") =>
    addIngestion(ctx.db, "2026-12-01", "2026-12-20", { status, ...unknown });
  await save("rejected");
  await expect(save("accepted")).rejects.toMatchObject({
    cause: { constraint: "ingestions_metadata_check" },
  });
});

it("書き出した日より後の日付まで受信したことにはできない", async () => {
  await expect(
    addIngestion(ctx.db, "2026-12-01", "2026-12-21", {
      exportedAt: new Date("2026-12-20T21:00:00+09:00"),
    }),
  ).rejects.toMatchObject({ cause: { constraint: "ingestions_range_to_check" } });
});

it("原本の変更と削除を拒み、状態と結果の記録だけを許す", async () => {
  await addIngestion(ctx.db, "2026-12-01", "2026-12-20");
  await expect(ctx.db.update(s.ingestions).set({ body: "[]" })).rejects.toMatchObject({
    cause: { message: expect.stringContaining("以外は変更できません") },
  });
  await expect(ctx.db.delete(s.ingestions)).rejects.toMatchObject({
    cause: { message: expect.stringContaining("削除できません") },
  });
  await ctx.db.update(s.ingestions).set({ status: "held", result: { ok: true } });
});

it("採用済みの受信があっても、期間の重なる次の受信を追加できる", async () => {
  await addIngestion(ctx.db, "2026-10-01", "2026-12-20");
  await addIngestion(ctx.db, "2026-10-01", "2026-12-27");
  const rows = await ctx.db.select({ status: s.ingestions.status }).from(s.ingestions);
  expect(rows).toEqual([{ status: "accepted" }, { status: "accepted" }]);
});
