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

it("同じIDの明細は2つ保存できない", async () => {
  const rawExportId = await addRawExport(testDb.db, "2026-12-01", "2026-12-20");
  const transaction = {
    id: "00000000-0000-5000-8000-000000000001",
    date: "2026-12-10",
    amount: 500,
  };
  await addTransaction(testDb.db, rawExportId, transaction);
  await expect(addTransaction(testDb.db, rawExportId, transaction)).rejects.toMatchObject({
    cause: { constraint: "transactions_pkey" },
  });
});
