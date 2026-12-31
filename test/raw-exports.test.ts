import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import * as schema from "../src/server/db/schema.ts";
import { openTestDb } from "./helpers/db.ts";
import { addRawExport } from "./helpers/rows.ts";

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

const add = (status: "accepted" | "rejected") =>
  addRawExport(testDb.db, "2026-12-01", "2026-12-20", { status });

it("同じexport_idは、拒否されたものを除いて1件だけ保存できる", async () => {
  await add("rejected");
  await add("accepted");
  await expect(add("accepted")).rejects.toMatchObject({
    cause: { constraint: "raw_exports_export_id_key" },
  });
});

it("拒否した受信は、書き出し日時や期間がなくても保存できる", async () => {
  const unknown = { exportId: null, exportedAt: null, rangeFrom: null, rangeTo: null };
  const save = (status: "accepted" | "rejected") =>
    addRawExport(testDb.db, "2026-12-01", "2026-12-20", { status, ...unknown });
  await save("rejected");
  await expect(save("accepted")).rejects.toMatchObject({
    cause: { constraint: "raw_exports_metadata_check" },
  });
});

it("書き出した日より後の日付まで受信したことにはできない", async () => {
  await expect(
    addRawExport(testDb.db, "2026-12-01", "2026-12-21", {
      exportedAt: new Date("2026-12-20T21:00:00+09:00"),
    }),
  ).rejects.toMatchObject({ cause: { constraint: "raw_exports_range_to_check" } });
});

it("原本の変更と削除を拒み、状態と結果の記録だけを許す", async () => {
  await addRawExport(testDb.db, "2026-12-01", "2026-12-20");
  await expect(testDb.db.update(schema.rawExports).set({ body: "[]" })).rejects.toMatchObject({
    cause: { message: expect.stringContaining("以外は変更できません") },
  });
  await expect(testDb.db.delete(schema.rawExports)).rejects.toMatchObject({
    cause: { message: expect.stringContaining("削除できません") },
  });
  await testDb.db.update(schema.rawExports).set({ status: "held", result: { ok: true } });
});

it("採用済みの受信があっても、期間の重なる次の受信を追加できる", async () => {
  await addRawExport(testDb.db, "2026-10-01", "2026-12-20");
  await addRawExport(testDb.db, "2026-10-01", "2026-12-27");
  const rows = await testDb.db.select({ status: schema.rawExports.status }).from(schema.rawExports);
  expect(rows).toEqual([{ status: "accepted" }, { status: "accepted" }]);
});
