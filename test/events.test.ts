import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openTestDb } from "./helpers/db.ts";
import { addEvent } from "./helpers/rows.ts";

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

it("同じ名前のイベントは2つ作れない", async () => {
  await addEvent(testDb.db, "京都旅行", "旅行");
  await expect(addEvent(testDb.db, "京都旅行", "旅行")).rejects.toMatchObject({
    cause: { constraint: "events_name_key" },
  });
});
