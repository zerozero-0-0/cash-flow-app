import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { receiveExport } from "../src/server/import/receive-export.ts";
import type { ExportPayload } from "../src/shared/export-payload.ts";
import { openTestDb } from "./helpers/db.ts";
import { payload, transaction } from "./helpers/payload.ts";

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

const receive = (values: Partial<ExportPayload> = {}) =>
  receiveExport(testDb.db, JSON.stringify(payload(values)));

const count = async (table: string) =>
  Number(
    (await testDb.db.execute(sql`select count(*) from ${sql.identifier(table)}`)).rows[0]!.count,
  );

const savedStatuses = async () =>
  (await testDb.db.execute(sql`select status from raw_exports order by id`)).rows.map(
    (row) => row.status,
  );

const paths = ({ result }: Awaited<ReturnType<typeof receiveExport>>) =>
  (result as { problems: { path: string }[] }).problems.map((problem) => problem.path);

const minutesLater = (minutes: number) => new Date(Date.now() + minutes * 60 * 1000).toISOString();

const full: Partial<ExportPayload> = {
  events: [{ name: "京都旅行", kind: "旅行" }],
  annotations: [
    {
      transaction_id: transaction().id,
      event: "京都旅行",
      is_event_confirmed: true,
      category: null,
    },
  ],
  mf_monthly_totals: [{ month: "2026-11", type: "expense", category: "食費", amount: 1000 }],
  analyses: [{ from: "2026-12-14", to: "2026-12-20", body: "架空の分析" }],
};

it("原本を保存し、明細、イベント、月次集計、分析文を取り込む", async () => {
  const body = JSON.stringify(payload(full));
  const result = { keptTransactionIds: [], missingTransactionIds: [] };
  expect(await receiveExport(testDb.db, body)).toEqual({ status: "accepted", result });

  const { rows } = await testDb.db.execute(sql`
    select
      raw_exports.status, raw_exports.body, raw_exports.result, events.name as event,
      mf_monthly_totals.amount::int as monthly_amount, analyses.body as analysis
    from raw_exports
    join transactions on transactions.raw_export_id = raw_exports.id
    join events on events.id = transactions.event_id
    join mf_monthly_totals on mf_monthly_totals.raw_export_id = raw_exports.id
    join analyses on analyses.raw_export_id = raw_exports.id
  `);
  expect(rows).toEqual([
    {
      status: "accepted",
      body,
      result,
      event: "京都旅行",
      monthly_amount: 1000,
      analysis: "架空の分析",
    },
  ]);
});

it.each([
  ["JSONでない本文", "{"],
  ["NUL文字を含む本文", "\0"],
  ["仕様と違う本文", JSON.stringify({ ...payload(), memo: "" })],
])("%sは、原本だけを残して拒否する", async (_, body) => {
  expect((await receiveExport(testDb.db, body)).status).toBe("rejected");
  expect(await savedStatuses()).toEqual(["rejected"]);
  expect(await count("transactions")).toBe(0);
});

it("同じ本文が再び届いたら、取り込まずに前回と同じ返事をする", async () => {
  const first = await receive(full);
  expect(await receive(full)).toEqual(first);
  expect(await savedStatuses()).toEqual(["accepted"]);
  expect(await count("analyses")).toBe(1);
});

it("同じ本文が同時に届いても、1回だけ取り込む", async () => {
  const results = await Promise.all([receive(full), receive(full)]);
  expect(results.map(({ status }) => status)).toEqual(["accepted", "accepted"]);
  expect(await savedStatuses()).toEqual(["accepted"]);
});

it("同じexport_idで内容が違えば拒否する", async () => {
  await receive();
  expect(paths(await receive({ transactions: [] }))).toEqual(["export_id"]);
  expect(await count("transactions")).toBe(1);
});

it("知らない項目の名前は、DBに保存できない文字を含んでいても、返事に出さずに拒否する", async () => {
  const body = JSON.stringify({ ...payload(), "架空食堂\0\ud800": "" });
  expect(await receiveExport(testDb.db, body)).toEqual({
    status: "rejected",
    result: { problems: [{ path: "", message: "知らない項目があります" }] },
  });
  expect(await savedStatuses()).toEqual(["rejected"]);
});

it("拒否されたら、同じexport_idで直して送り直せる", async () => {
  expect((await receive({ exported_at: minutesLater(60) })).status).toBe("rejected");
  expect((await receive()).status).toBe("accepted");
  expect(await savedStatuses()).toEqual(["rejected", "accepted"]);
});

it("保留中に同じ本文が届いたら保留と返し、内容が違えば拒否する", async () => {
  const { result } = await receive();
  await testDb.db.execute(sql`update raw_exports set status = 'held'`);
  expect(await receive()).toEqual({ status: "held", result });
  expect(paths(await receive({ transactions: [] }))).toEqual(["export_id"]);
});

it("取り込み済みのものより古いデータは拒否する", async () => {
  await receive();
  const older = await receive({
    export_id: "older",
    exported_at: "2026-12-20T20:59:59+09:00",
    transactions: [],
  });
  expect(paths(older)).toEqual(["exported_at"]);
  expect(await count("transactions")).toBe(1);
});

it("新旧2つが同時に届いても、新しいほうが残る", async () => {
  const older = { export_id: "older", exported_at: "2026-12-20T20:00:00+09:00", transactions: [] };
  const [, newer] = await Promise.all([receive(older), receive()]);
  expect(newer.status).toBe("accepted");
  expect(await count("transactions")).toBe(1);
});

it("書き出した日時は、時計のずれとして10分先まで許す", async () => {
  expect(paths(await receive({ exported_at: minutesLater(11) }))).toEqual(["exported_at"]);
  expect((await receive({ exported_at: minutesLater(9) })).status).toBe("accepted");
});

it("途中で失敗したら、何も残さない", async () => {
  // 最後に取り込む分析文だけが失敗するようにする
  await testDb.db.execute(sql`alter table analyses add constraint fail check (body = '')`);
  try {
    await expect(receive(full)).rejects.toMatchObject({ cause: { constraint: "fail" } });
  } finally {
    await testDb.db.execute(sql`alter table analyses drop constraint fail`);
  }
  const tables = ["raw_exports", "transactions", "events", "mf_monthly_totals"];
  expect(await Promise.all(tables.map(count))).toEqual([0, 0, 0, 0]);
});
