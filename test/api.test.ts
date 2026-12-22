import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { dismiss, ingest } from "../src/server/ingest/ingest.ts";
import { getStatus } from "../src/server/queries.ts";
import type { Payload } from "../src/shared/payload.ts";
import { openTestDb } from "./helpers/db.ts";
import { label, payload, tx } from "./helpers/payload.ts";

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

const send = (overrides: Partial<Payload>) =>
  ingest(ctx.db, JSON.stringify(payload(overrides)), new Date("2026-12-31T00:00:00Z"));
async function get(path: string) {
  const response = await createApp({ db: ctx.db, auth: { mode: "none" } }).request(`/api${path}`);
  return { status: response.status, body: await response.json() };
}

const range = { from: "2026-10-15", to: "2026-12-20" };
const salary = tx({
  type: "income",
  category: "収入",
  subcategory: "給与",
  description: "架空商事 給与",
  amount: 300000,
  date: "2026-11-25",
});
const points = tx({
  type: "income",
  category: "収入",
  subcategory: "その他入金",
  description: "ポイント還元",
  amount: 50,
  date: "2026-11-26",
});

it("受信が1件もなくても、空の結果を返す", async () => {
  expect((await get("/months")).body).toEqual({ months: [], provisionalMonth: null });
  expect((await get("/income")).body).toEqual({
    months: [],
    provisionalMonth: null,
    transactions: [],
  });
  expect((await get("/labels")).body).toEqual([]);
  expect((await get("/analyses")).body).toEqual([]);
  expect((await get("/status")).body).toMatchObject({ receivedAt: null, isStale: false });
});

describe("/months", () => {
  const sourcesOf = async (month: string) => {
    const { body } = await get("/months");
    const found = body.months.find((m: { month: string }) => m.month === month);
    return [found.expense.source, found.income.source];
  };
  const first = tx({ date: "2026-09-01" });
  const sendEach = async (ranges: Payload["range"][], overrides: Partial<Payload>[] = []) => {
    for (const [i, each] of ranges.entries()) {
      const day = String(21 + i);
      await send({
        export_id: `r${i}`,
        exported_at: `2026-12-${day}T21:00:00+09:00`,
        range: each,
        transactions: [],
        ...overrides[i],
      });
    }
  };
  const start = { from: "2026-09-01", to: "2026-09-30" };

  it("複数の受信に分かれていても、全日程が揃えば受信済みとする", async () => {
    await sendEach(
      [start, { from: "2026-10-01", to: "2026-10-15" }, { from: "2026-10-16", to: "2026-11-10" }],
      [{ transactions: [first] }],
    );
    expect(await sourcesOf("2026-10")).toEqual(["detail", "detail"]);
  });

  it("1日でも抜けた月は、一部だけの受信とする", async () => {
    await sendEach(
      [start, { from: "2026-10-01", to: "2026-10-10" }, { from: "2026-10-12", to: "2026-11-10" }],
      [{ transactions: [first] }],
    );
    expect(await sourcesOf("2026-10")).toEqual(["partial", "partial"]);
  });

  it("保留した受信の期間は、受信済みに含めない", async () => {
    await sendEach(
      [start, { from: "2026-10-01", to: "2026-10-31" }, { from: "2026-11-01", to: "2026-11-10" }],
      [{ transactions: [first] }, { transactions: [tx({ date: "2026-10-05", amount: -1 })] }],
    );
    expect(await sourcesOf("2026-10")).toEqual(["missing", "missing"]);
  });

  it("最終受信日より後の月次集計の月も並べる", async () => {
    const summary = { month: "2026-12", type: "expense" as const, category: "食費", amount: 1 };
    await sendEach([start], [{ transactions: [first], monthly_summary: [summary] }]);
    expect(await sourcesOf("2026-12")).toEqual(["summary", "missing"]);
  });

  it("データのない月と、受信済みで0円の月を区別する", async () => {
    await send({
      range: { from: "2026-11-01", to: "2026-12-20" },
      transactions: [],
      monthly_summary: [{ month: "2026-09", type: "expense", category: "食費", amount: 1 }],
    });
    const { body } = await get("/months");
    expect(
      body.months.map((m: { month: string; expense: { source: string } }) => [
        m.month,
        m.expense.source,
      ]),
    ).toEqual([
      ["2026-09", "summary"],
      ["2026-10", "missing"],
      ["2026-11", "detail"],
      ["2026-12", "detail"],
    ]);
  });

  it("明細のない月を0円で埋め、最終受信日を含む月を未確定にする", async () => {
    await send({
      range,
      transactions: [tx({ date: "2026-12-10" })],
      monthly_summary: [{ month: "2026-10", type: "expense", category: "食費", amount: 9000 }],
    });
    const { body } = await get("/months");
    expect(body.provisionalMonth).toBe("2026-12");
    expect(body.months).toEqual([
      {
        month: "2026-10",
        expense: {
          total: 9000,
          source: "summary",
          categories: [{ category: "食費", amount: 9000 }],
        },
        income: { total: 0, source: "partial", categories: [] },
      },
      {
        month: "2026-11",
        expense: { total: 0, source: "detail", categories: [] },
        income: { total: 0, source: "detail", categories: [] },
      },
      {
        month: "2026-12",
        expense: {
          total: 1000,
          source: "detail",
          categories: [{ category: "食費", amount: 1000 }],
        },
        income: { total: 0, source: "detail", categories: [] },
      },
    ]);
  });

  it("月の支出の明細を、ラベル付きで返す", async () => {
    const t = tx();
    await send({
      transactions: [t, tx({ date: "2026-12-01", amount: 5 })],
      label_definitions: [{ name: "旅行", parent: null }],
      labels: [label(t, { 旅行: "auto" })],
    });
    const { body } = await get("/months/2026-12/expenses");
    expect(body).toMatchObject([
      { amount: 1000, account: "あおぞらカード", labels: [{ name: "旅行", status: "auto" }] },
      { amount: 5, labels: [] },
    ]);
    expect((await get("/months/2026-13/expenses")).status).toBe(400);
  });
});

it("/income は給与とそれ以外を分け、月次集計の月は内訳をnullにする", async () => {
  await send({
    range,
    transactions: [salary, points],
    monthly_summary: [{ month: "2026-10", type: "income", category: "収入", amount: 280000 }],
  });
  const { body } = await get("/income");
  expect(body.months).toEqual([
    { month: "2026-10", source: "summary", total: 280000, salary: null, other: null },
    { month: "2026-11", source: "detail", total: 300050, salary: 300000, other: 50 },
    { month: "2026-12", source: "detail", total: 0, salary: 0, other: 0 },
  ]);
  expect(body.transactions).toHaveLength(2);
});

describe("/labels", () => {
  const flight = tx({ description: "架空航空", amount: 30000, date: "2026-11-01" });
  const hotel = tx({ description: "架空旅館", amount: 20000, date: "2026-12-12" });
  const souvenir = tx({ description: "架空みやげ", amount: 3000, date: "2026-12-13" });

  beforeEach(async () => {
    await send({
      range,
      transactions: [flight, hotel, souvenir],
      label_definitions: [
        { name: "旅行", parent: null },
        { name: "京都旅行", parent: "旅行" },
        { name: "台湾旅行", parent: "旅行" },
        { name: "使っていない", parent: null },
      ],
      labels: [
        label(flight, { 台湾旅行: "confirmed" }),
        label(hotel, { 旅行: "auto", 京都旅行: "confirmed" }),
        label(souvenir, { 京都旅行: "auto", 台湾旅行: "auto" }, { excluded: true }),
      ],
    });
  });

  it("親は子の明細を含め、両方付いた明細を1回だけ数え、除外は数えない", async () => {
    const { body } = await get("/labels");
    const summary = Object.fromEntries(
      body.map((l: { name: string; expense: number; count: number }) => [
        l.name,
        [l.expense, l.count],
      ]),
    );
    expect(summary).toEqual({
      旅行: [50000, 2],
      京都旅行: [20000, 1],
      台湾旅行: [30000, 1],
      使っていない: [0, 0],
    });
  });

  it("月をまたいだ明細の一覧を返す", async () => {
    const labels = (await get("/labels")).body as { id: number; name: string }[];
    const trip = labels.find((l) => l.name === "旅行")!;
    const { body } = await get(`/labels/${trip.id}/transactions`);
    expect(body.map((t: { description: string }) => t.description)).toEqual([
      "架空旅館",
      "架空航空",
    ]);
    expect((await get("/labels/999/transactions")).body).toEqual([]);
    expect((await get("/labels/abc/transactions")).status).toBe(400);
  });
});

it("/labels は数年分のデータでも数秒以内に返す", async () => {
  await send({});
  await ctx.db.execute(sql`
    insert into fact_transactions
      (ingestion_id, content_hash, seq, date, account_id, category_id, description, amount, type)
    select ingestion_id, 'bulk' || n, 1, date, account_id, category_id, '架空', 1, 'expense'
    from fact_transactions, generate_series(1, 20000) n
  `);
  await ctx.db.execute(sql`
    insert into dim_labels (name, is_defined, parent_id)
    select 'ラベル' || n, true, null from generate_series(1, 20) n
  `);
  await ctx.db.execute(sql`
    insert into dim_labels (name, is_defined, parent_id)
    select '子' || n, true, (select min(id) from dim_labels) + n % 20 from generate_series(1, 280) n
  `);
  await ctx.db.execute(sql`
    insert into bridge_transaction_labels
    select id, (select min(id) from dim_labels) + 20 + id % 280, 'auto'
    from fact_transactions where id % 2 = 0
  `);
  const startedAt = performance.now();
  const { body } = await get("/labels");
  expect(performance.now() - startedAt).toBeLessThan(3000);
  expect(body).toHaveLength(300);
}, 20_000);

describe("/status", () => {
  const minus = [tx({ amount: -1 })];
  const problems = async () =>
    (await get("/status")).body.problems.map((p: { id: number; status: string }) => [
      p.id,
      p.status,
    ]);

  it("取り込めた受信が1件もなくても、保留を伝える", async () => {
    await send({ transactions: minus });
    expect(await problems()).toEqual([[1, "held"]]);
  });

  it("保留は届いた順でなく書き出した順で、採用より新しいものだけを伝える", async () => {
    const at = (day: number) => `2026-12-${day}T21:00:00+09:00`;
    await send({ export_id: "newer", exported_at: at(22), transactions: minus });
    await send({ export_id: "same", exported_at: at(21), transactions: minus });
    await ingest(ctx.db, "{");
    await send({ export_id: "ok", exported_at: at(21) });
    expect(await problems()).toEqual([[1, "held"]]);
  });

  it("拒否が続いても、保留が埋もれない", async () => {
    await send({ transactions: minus });
    for (let i = 0; i < 6; i += 1) await ingest(ctx.db, "{");
    expect((await problems())[0]).toEqual([1, "held"]);
  });

  it("破棄した保留は知らせず、除外した明細は要確認に数えない", async () => {
    const t = tx();
    await send({
      export_id: "ok",
      transactions: [t],
      label_definitions: [{ name: "旅行", parent: null }],
      labels: [label(t, { 旅行: "needs_review" }, { excluded: true })],
    });
    const held = await send({
      export_id: "held",
      exported_at: "2026-12-21T21:00:00+09:00",
      transactions: [t, tx({ amount: -1 })],
    });
    expect((await get("/status")).body.problems).toHaveLength(1);
    await dismiss(ctx.db, held.ingestion_id);
    expect((await get("/status")).body).toMatchObject({ problems: [], needsReview: 0 });
  });

  it("最後に取り込めた受信より後の、保留と拒否だけを伝える", async () => {
    await send({ export_id: "old", transactions: [tx({ amount: -1 })] });
    await send({ export_id: "ok", exported_at: "2026-12-21T21:00:00+09:00" });
    expect((await get("/status")).body).toMatchObject({ lastDay: "2026-12-20", problems: [] });

    await send({
      export_id: "new",
      exported_at: "2026-12-22T21:00:00+09:00",
      transactions: [tx({ amount: -1 })],
    });
    await ingest(ctx.db, "{");
    expect((await get("/status")).body.problems).toEqual([
      { id: 3, status: "held", reasons: ["負の金額の明細が新しく1件あります"] },
      { id: 4, status: "rejected", reasons: ["JSONとして読めません"] },
    ]);
  });

  it("8日を超えて受信がなければ知らせる", async () => {
    await send({});
    const after = (days: number) => new Date(Date.now() + days * 86_400_000);
    expect((await getStatus(ctx.db, after(7.9))).isStale).toBe(false);
    expect((await getStatus(ctx.db, after(8.1))).isStale).toBe(true);
  });
});

it("/analyses は新しい順に返す", async () => {
  const analysis = (markdown: string) => ({ from: "2026-12-14", to: "2026-12-20", markdown });
  await send({ export_id: "1", analysis: analysis("古い") });
  await send({
    export_id: "2",
    exported_at: "2026-12-21T21:00:00+09:00",
    analysis: analysis("新しい"),
  });
  const { body } = await get("/analyses");
  expect(body.map((a: { markdown: string }) => a.markdown)).toEqual(["新しい", "古い"]);
});
