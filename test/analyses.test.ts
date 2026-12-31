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

it("分析文は、1回の受信につき1件だけ保存できる", async () => {
  const rawExportId = await addRawExport(testDb.db, "2026-12-01", "2026-12-20");
  const add = () =>
    testDb.db.insert(schema.analyses).values({
      rawExportId,
      periodFrom: "2026-12-14",
      periodTo: "2026-12-20",
      markdown: "架空の分析",
    });
  await add();
  await expect(add()).rejects.toMatchObject({
    cause: { constraint: "analyses_raw_export_id_key" },
  });
});
