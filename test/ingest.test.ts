import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { approve, dismiss, ingest, rebuild } from "../src/server/ingest/ingest.ts";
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

const NOW = new Date("2026-12-31T00:00:00Z");
const send = (input: unknown) => ingest(ctx.db, JSON.stringify(input), NOW);

/** n回目の週次送信。書き出し日時とIDだけが進む */
const week = (n: number, overrides: Partial<Payload> = {}) =>
  payload({
    export_id: `export-${n}`,
    exported_at: `2026-12-${20 + n}T21:00:00+09:00`,
    ...overrides,
  });

const rows = async (query: ReturnType<typeof sql>) => (await ctx.db.execute(query)).rows;
const amounts = async () =>
  (await rows(sql`select amount::float8 as amount from v_transactions order by date, id`)).map(
    (r) => r.amount,
  );
const labels = async () =>
  (
    await rows(sql`
      select t.description || ':' || l.name || ':' || b.status as label
      from bridge_transaction_labels b
      join dim_labels l on l.id = b.label_id
      join fact_transactions t on t.id = b.transaction_id
      order by 1
    `)
  ).map((r) => r.label);

const definitions = [
  { name: "旅行", parent: null },
  { name: "京都旅行", parent: "旅行" },
];
const hotel = tx({ description: "架空旅館", amount: 20000, date: "2026-12-12" });

describe("明細の取り込み", () => {
  it("取り込んで、件数を返す", async () => {
    const result = await send(week(1, { transactions: [tx(), hotel] }));
    expect(result).toMatchObject({
      status: "accepted",
      duplicate: false,
      warnings: [],
      counts: { transactions: 2, labels: 0, needs_review: 0, unmatched_labels: 0 },
    });
    expect(await amounts()).toEqual([1000, 20000]);
  });

  it("同じ日・店・金額の明細を、別々の明細として数える", async () => {
    await send(week(1, { transactions: [tx(), tx(), tx()] }));
    expect(await amounts()).toEqual([1000, 1000, 1000]);
  });

  it("同じデータの再送では二重に登録しない", async () => {
    const first = await send(week(1));
    const second = await send(week(1));
    expect(second).toEqual({ ...first, duplicate: true });
    expect(await rows(sql`select 1 from ingestions`)).toHaveLength(1);
  });

  it("範囲内は入れ替え、範囲外の古い明細は残す", async () => {
    const old = tx({ date: "2026-11-05", amount: 1 });
    await send(
      week(1, {
        range: { from: "2026-11-01", to: "2026-12-20" },
        transactions: [old, tx({ amount: 500, description: "仮の摘要" })],
      }),
    );
    await send(week(2, { transactions: [tx({ amount: 500, description: "確定した摘要" })] }));
    expect(await amounts()).toEqual([1, 500]);
  });

  it("カテゴリの修正を反映し、空のサブカテゴリは未分類にする", async () => {
    await send(week(1));
    await send(week(2, { transactions: [tx({ category: "日用品", subcategory: null })] }));
    expect(await rows(sql`select category, subcategory from v_transactions`)).toEqual([
      { category: "日用品", subcategory: "未分類" },
    ]);
  });
});

describe("拒否", () => {
  it.each<[string, unknown, string]>([
    ["形式違い", { hello: "Muse" }, "schema_version"],
    ["件数の不一致", { ...week(2), transactions: [] }, "一致しません"],
    ["未来の日時", week(2, { exported_at: "2027-01-05T00:00:00+09:00" }), "未来の日時"],
    [
      "書き出し日より後の範囲",
      week(2, { range: { from: "2026-12-01", to: "2026-12-31" } }),
      "後です",
    ],
    ["古いデータ", week(2, { exported_at: "2026-12-20T00:00:00+09:00" }), "新しくありません"],
    ["同じIDで別の内容", { ...week(2), export_id: "export-1" }, "内容の違うデータ"],
  ])("%s: 原本だけ残し、表示中のデータを変えない", async (_name, input, message) => {
    await send(week(1));
    const result = await send(input);
    expect(result.status).toBe("rejected");
    expect(result.errors.join("\n")).toContain(message);
    expect(await amounts()).toEqual([1000]);
    expect(await rows(sql`select status from ingestions order by id`)).toEqual([
      { status: "accepted" },
      { status: "rejected" },
    ]);
  });

  it.each(["{ 壊れたJSON", "", "\0", '{"description":"\\u0000"}'])(
    "読めない本文 %j も原本を残す",
    async (body) => {
      const result = await ingest(ctx.db, body, NOW);
      expect(result.status).toBe("rejected");
      expect(await rows(sql`select 1 from ingestions`)).toHaveLength(1);
    },
  );

  it("拒否されたあと、同じexport_idで直して送り直せる", async () => {
    expect((await send({ ...week(1), transactions: [] })).status).toBe("rejected");
    expect((await send(week(1))).status).toBe("accepted");
  });
});

const many = (n: number) =>
  Array.from({ length: n }, (_, i) => tx({ description: `架空ストア${i}`, amount: 100 }));

describe("保留", () => {
  it("負の金額は保留し、承認すると支出から差し引く", async () => {
    const result = await send(week(1, { transactions: [tx(), tx({ amount: -300 })] }));
    expect(result).toMatchObject({ status: "held", holds: ["負の金額の明細が1件あります"] });
    expect(await amounts()).toEqual([]);

    await approve(ctx.db, result.ingestion_id);
    expect(await amounts()).toEqual([1000, -300]);
    await expect(approve(ctx.db, result.ingestion_id)).rejects.toThrow("保留中ではありません");
  });

  it("明細の急減は保留し、前回のデータを残す", async () => {
    await send(week(1, { transactions: many(10) }));
    expect(await send(week(2, { transactions: many(5) }))).toMatchObject({ status: "accepted" });
    await send(week(3, { transactions: many(10) }));
    const result = await send(week(4, { transactions: many(4) }));
    expect(result.holds).toEqual(["2026-12 の明細が10件から4件に減っています"]);
    expect(await amounts()).toHaveLength(10);
  });

  it("保留中により新しいデータを取り込んだら、古い方は承認できない", async () => {
    const held = await send(week(1, { transactions: [tx({ amount: -1 })] }));
    await send(week(2));
    await expect(approve(ctx.db, held.ingestion_id)).rejects.toThrow("新しくありません");
    await dismiss(ctx.db, held.ingestion_id);
    expect(await rows(sql`select status from ingestions where id = ${held.ingestion_id}`)).toEqual([
      { status: "rejected" },
    ]);
  });
});

describe("ラベル", () => {
  const base = { transactions: [hotel], label_definitions: definitions };

  it("任意個のラベルと親子関係を取り込む", async () => {
    await send(
      week(1, { ...base, labels: [label(hotel, { 旅行: "auto", 京都旅行: "confirmed" })] }),
    );
    expect(await labels()).toEqual(["架空旅館:京都旅行:confirmed", "架空旅館:旅行:auto"]);
    expect(
      await rows(sql`
        select c.name, p.name as parent from dim_labels c
        left join dim_labels p on p.id = c.parent_id order by c.id
      `),
    ).toEqual([
      { name: "旅行", parent: null },
      { name: "京都旅行", parent: "旅行" },
    ]);
  });

  it("同じ内容の明細が複数あるとき、seqで指定した方に付ける", async () => {
    const second = label(tx(), { 旅行: "auto" }, { seq: 2 });
    await send(week(1, { ...base, transactions: [tx(), tx()], labels: [second] }));
    expect(
      await rows(sql`
        select t.seq from bridge_transaction_labels b
        join fact_transactions t on t.id = b.transaction_id
      `),
    ).toEqual([{ seq: 2 }]);
  });

  it("確定済みのラベルは、消えても自動に戻っても維持する", async () => {
    await send(week(1, { ...base, labels: [label(hotel, { 京都旅行: "confirmed" })] }));
    const reverted = await send(week(2, { ...base, labels: [label(hotel, { 京都旅行: "auto" })] }));
    expect(reverted.warnings.join()).toContain("auto に戻された");
    const vanished = await send(week(3, { ...base, labels: [] }));
    expect(vanished.warnings.join()).toContain("removed の指定なしに消えた");
    expect(await labels()).toEqual(["架空旅館:京都旅行:confirmed"]);
  });

  it("removedなら確定済みでも外す", async () => {
    await send(week(1, { ...base, labels: [label(hotel, { 京都旅行: "confirmed" })] }));
    const result = await send(
      week(2, { ...base, labels: [label(hotel, { 京都旅行: "removed" })] }),
    );
    expect(result.warnings).toEqual([]);
    expect(await labels()).toEqual([]);
  });

  it("定義にないラベルは要確認にする", async () => {
    const result = await send(week(1, { ...base, labels: [label(hotel, { 謎: "confirmed" })] }));
    expect(result.warnings).toEqual([
      "ラベル「謎」は label_definitions にないため、要確認にしました",
    ]);
    expect(await labels()).toEqual(["架空旅館:謎:needs_review"]);
  });

  it("使われなくなった未定義のラベルは消える", async () => {
    await send(week(1, { ...base, labels: [label(hotel, { 謎: "auto" })] }));
    await send(week(2, base));
    expect(await rows(sql`select name from dim_labels order by id`)).toHaveLength(2);
  });

  it("日付と摘要が変わった明細には、要確認で引き継ぐ", async () => {
    const settled = { ...hotel, date: "2026-12-14", description: "架空旅館 本館" };
    const result = await send(
      week(1, {
        ...base,
        transactions: [settled],
        labels: [label(hotel, { 京都旅行: "confirmed" }, { excluded: true })],
      }),
    );
    expect(await labels()).toEqual(["架空旅館 本館:京都旅行:needs_review"]);
    expect(await amounts()).toEqual([20000]);
    expect(result.warnings.join()).toContain("除外の指定は引き継いでいません");
  });

  it.each([
    ["候補が同じ近さで2件", [{ date: "2026-12-11" }, { date: "2026-12-13" }]],
    ["日付が離れすぎ", [{ date: "2026-12-18" }]],
    ["金額が違う", [{ date: "2026-12-13", amount: 19999 }]],
  ])("%sなら引き継がない", async (_name, moved) => {
    const result = await send(
      week(1, {
        ...base,
        transactions: moved.map((m) => ({ ...hotel, description: "別の摘要", ...m })),
        labels: [label(hotel, { 京都旅行: "confirmed" })],
      }),
    );
    expect(result.counts).toMatchObject({ labels: 0, unmatched_labels: 1 });
  });

  it("除外の指定は、台帳から消えても維持し、falseなら解除する", async () => {
    await send(week(1, { ...base, labels: [label(hotel, {}, { excluded: true })] }));
    expect(await amounts()).toEqual([]);
    const vanished = await send(week(2, base));
    expect(vanished.warnings.join()).toContain("除外の指定が台帳から消えた");
    expect(await amounts()).toEqual([]);
    await send(week(3, { ...base, labels: [label(hotel, {}, { excluded: false })] }));
    expect(await amounts()).toEqual([20000]);
  });
});

const summary = (month: string, category: string, amount: number) => ({
  month,
  type: "expense" as const,
  category,
  amount,
});

describe("月次集計との照合", () => {
  it("ずれを警告し、取り込みは続ける", async () => {
    const result = await send(
      week(0, {
        monthly_summary: [
          { month: "2026-11", type: "expense", category: "食費", amount: 9000 },
          { month: "2026-12", type: "expense", category: "食費", amount: 1500 },
        ],
      }),
    );
    expect(result.status).toBe("accepted");
    expect(result.reconciliation).toEqual([
      { month: "2026-12", type: "expense", detail: 1000, summary: 1500 },
      { month: "2026-12", type: "income", detail: 0, summary: 0 },
    ]);
    expect(result.warnings).toEqual([
      "2026-12 の支出が、MEの月次集計とずれています（明細 1000円、集計 1500円）",
    ]);
  });

  it("送られた月だけを入れ替える", async () => {
    await send(
      week(1, { monthly_summary: [summary("2026-10", "食費", 1), summary("2026-11", "食費", 2)] }),
    );
    await send(week(2, { monthly_summary: [summary("2026-11", "交通費", 3)] }));
    expect(
      await rows(
        sql`select month, category, amount::float8 as amount from fact_monthly_summaries order by month`,
      ),
    ).toEqual([
      { month: "2026-10", category: "食費", amount: 1 },
      { month: "2026-11", category: "交通費", amount: 3 },
    ]);
  });
});

const snapshot = async () => ({
  amounts: await amounts(),
  labels: await labels(),
  monthly: await rows(sql`select * from v_monthly_categories order by month`),
  analyses: await rows(sql`select markdown from analyses`),
});

describe("rebuild", () => {
  it("受信JSONだけから、同じ状態を作り直せる", async () => {
    const analysis = { from: "2026-12-14", to: "2026-12-20", markdown: "架空の分析" };
    await send(
      week(1, {
        transactions: [hotel, tx({ amount: 700 })],
        label_definitions: definitions,
        labels: [label(hotel, { 京都旅行: "confirmed" })],
        monthly_summary: [{ month: "2026-11", type: "expense", category: "食費", amount: 9000 }],
      }),
    );
    await send(week(2, { transactions: [hotel], label_definitions: definitions, analysis }));
    await send(week(3, { transactions: [tx({ amount: -1 })] }));

    const before = await snapshot();
    expect(await rebuild(ctx.db)).toBe(2);
    expect(await snapshot()).toEqual(before);
    expect(before.labels).toEqual(["架空旅館:京都旅行:confirmed"]);
  });
});

it("同時に受信しても、混ざらずに1件ずつ処理する", async () => {
  const results = await Promise.all([1, 2, 3].map((n) => send(week(n))));
  expect(results.some((r) => r.status === "accepted")).toBe(true);
  expect(await amounts()).toEqual([1000]);
});
