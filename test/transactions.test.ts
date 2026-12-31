import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openTestDb } from "./helpers/db.ts";
import { addRawExport, addTransaction } from "./helpers/rows.ts";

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

it("同じ内容の明細は、何件目かが違うときだけ複数保存できる", async () => {
  const rawExportId = await addRawExport(testDb.db, "2026-12-01", "2026-12-20");
  const add = (occurrenceNo: number) =>
    addTransaction(testDb.db, rawExportId, { date: "2026-12-10", amount: 500, occurrenceNo });
  await add(1);
  await add(2);
  await expect(add(2)).rejects.toMatchObject({ cause: { constraint: "transactions_content_key" } });
});
