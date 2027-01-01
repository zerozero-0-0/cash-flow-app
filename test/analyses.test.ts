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

it("分析文は、1回の受信に期間が違えば複数、同じ期間なら1件だけ保存できる", async () => {
  const rawExportId = await addRawExport(testDb.db, "2026-12-01", "2026-12-20");
  const add = (periodFrom: string) =>
    testDb.db
      .insert(schema.analyses)
      .values({ rawExportId, periodFrom, periodTo: "2026-12-20", markdown: "架空の分析" });
  await add("2026-12-14");
  await add("2026-12-01");
  await expect(add("2026-12-01")).rejects.toMatchObject({
    cause: { constraint: "analyses_period_key" },
  });
});
