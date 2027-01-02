import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { importEvents } from "../src/server/import/events.ts";
import { openTestDb } from "./helpers/db.ts";
import { addRawExport, addTransaction } from "./helpers/rows.ts";

const FIRST = "00000000-0000-5000-8000-000000000001";
const SECOND = "00000000-0000-5000-8000-000000000002";
const KYOTO = { name: "京都旅行", kind: "旅行" };
const PARTY = { name: "忘年会2026", kind: "飲み会" };

let testDb: Awaited<ReturnType<typeof openTestDb>>;
beforeAll(async () => {
  testDb = await openTestDb();
});
beforeEach(async () => {
  await testDb.reset();
  const rawExportId = await addRawExport(testDb.db, "2026-12-01", "2026-12-20");
  // 1件目は、受信した期間より古い明細
  await addTransaction(testDb.db, rawExportId, { id: FIRST, date: "2026-01-10", amount: 1000 });
  await addTransaction(testDb.db, rawExportId, { id: SECOND, date: "2026-12-10", amount: 2000 });
});
afterAll(async () => {
  await testDb.close();
});

const annotation = (transaction_id: string, event: string | null, is_event_confirmed: boolean) => ({
  transaction_id,
  event,
  is_event_confirmed,
  category: null,
});

/** 明細の順に [イベント, 種類, 確定したか] */
const state = async () =>
  (
    await testDb.db.execute(sql`
      select events.name, events.kind, is_event_confirmed
      from transactions left join events on events.id = event_id
      order by transactions.id
    `)
  ).rows.map((row) => [row.name, row.kind, row.is_event_confirmed]);

const eventNames = async () =>
  (await testDb.db.execute(sql`select name from events order by name`)).rows.map((row) => row.name);

it("受信した期間より古い明細にも、イベントを付ける", async () => {
  const result = await importEvents(testDb.db, {
    events: [KYOTO, PARTY],
    annotations: [annotation(FIRST, "京都旅行", true), annotation(SECOND, "忘年会2026", false)],
  });
  expect(await state()).toEqual([
    ["京都旅行", "旅行", true],
    ["忘年会2026", "飲み会", false],
  ]);
  expect(result).toEqual({ keptTransactionIds: [], missingTransactionIds: [] });
});

it("未確定の判断は、次に届いた内容に合わせる", async () => {
  await importEvents(testDb.db, {
    events: [KYOTO],
    annotations: [annotation(FIRST, "京都旅行", false), annotation(SECOND, "京都旅行", false)],
  });
  const result = await importEvents(testDb.db, {
    events: [PARTY],
    annotations: [annotation(FIRST, "忘年会2026", false)],
  });
  expect(await state()).toEqual([
    ["忘年会2026", "飲み会", false],
    [null, null, false],
  ]);
  expect(result.keptTransactionIds).toEqual([]);
});

it("確定済みの判断は、未確定に戻っても、行が抜けても変えずに知らせる", async () => {
  await importEvents(testDb.db, {
    events: [KYOTO],
    annotations: [annotation(FIRST, "京都旅行", true), annotation(SECOND, null, true)],
  });
  const result = await importEvents(testDb.db, {
    events: [PARTY],
    annotations: [annotation(SECOND, "忘年会2026", false)],
  });
  expect(await state()).toEqual([
    ["京都旅行", "旅行", true],
    [null, null, true],
  ]);
  expect(result.keptTransactionIds).toEqual([FIRST, SECOND]);
});

it("確定済みの判断も、本人が確定し直せば変わる", async () => {
  await importEvents(testDb.db, {
    events: [KYOTO],
    annotations: [annotation(FIRST, "京都旅行", true), annotation(SECOND, "京都旅行", true)],
  });
  const result = await importEvents(testDb.db, {
    events: [PARTY],
    annotations: [annotation(FIRST, "忘年会2026", true), annotation(SECOND, null, true)],
  });
  expect(await state()).toEqual([
    ["忘年会2026", "飲み会", true],
    [null, null, true],
  ]);
  expect(result.keptTransactionIds).toEqual([]);
});

it("イベントの種類を直し、届かず使われてもいないイベントを消す", async () => {
  await importEvents(testDb.db, { events: [KYOTO, PARTY], annotations: [] });
  await importEvents(testDb.db, {
    events: [{ name: "京都旅行", kind: "国内旅行" }],
    annotations: [annotation(FIRST, "京都旅行", false)],
  });
  expect(await eventNames()).toEqual(["京都旅行"]);
  expect((await state())[0]).toEqual(["京都旅行", "国内旅行", false]);
});

it("確定した判断の明細が見つからなければ知らせる", async () => {
  const unknown = "00000000-0000-5000-8000-000000000009";
  const result = await importEvents(testDb.db, {
    events: [KYOTO],
    annotations: [
      annotation(unknown, "京都旅行", true),
      annotation("00000000-0000-5000-8000-000000000008", "京都旅行", false),
    ],
  });
  expect(result.missingTransactionIds).toEqual([unknown]);
  // 明細がまだなくても、届いたイベントは残す
  expect(await eventNames()).toEqual(["京都旅行"]);
});
