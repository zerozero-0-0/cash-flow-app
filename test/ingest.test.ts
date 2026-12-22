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

  it("1文に収まらない件数でも、1件も落とさない", async () => {
    const transactions = Array.from({ length: 2500 }, (_, i) =>
      tx({ description: `架空ストア${i}`, amount: i }),
    );
    await send(week(1, { transactions }));
    const [row] = await rows(
      sql`select count(*)::int as n, sum(amount)::int as total from fact_transactions`,
    );
    expect(row).toEqual({ n: 2500, total: (2499 * 2500) / 2 });
  });

  it("表記だけが違う口座を1つにまとめる", async () => {
    await send(
      week(1, { transactions: ["ＡＢ銀行", "AB銀行"].map((name) => tx({ account_name: name })) }),
    );
    expect(await rows(sql`select name from dim_accounts`)).toEqual([{ name: "AB銀行" }]);
  });

  it("カテゴリの修正を反映する", async () => {
    await send(week(1));
    await send(week(2, { transactions: [tx({ category: "日用品", subcategory: "雑貨" })] }));
    expect(await rows(sql`select category, subcategory from v_transactions`)).toEqual([
      { category: "日用品", subcategory: "雑貨" },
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
    [
      "同じ日時の別データ",
      week(2, { exported_at: "2026-12-21T21:00:00+09:00" }),
      "新しくありません",
    ],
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

  it.each(["{ 壊れたJSON", "", "\0", '{"description":"\\u0000"}', '{"\\u0000\\ud800":1}'])(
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
    expect(result).toMatchObject({ status: "held", holds: ["負の金額の明細が新しく1件あります"] });
    expect(await amounts()).toEqual([]);

    await approve(ctx.db, result.ingestion_id);
    expect(await amounts()).toEqual([1000, -300]);
    await expect(approve(ctx.db, result.ingestion_id)).rejects.toThrow("保留中ではありません");
  });

  it("承認済みの負の明細は、翌週に保留しない", async () => {
    const transactions = [tx({ amount: -300 })];
    const held = await send(week(1, { transactions }));
    await approve(ctx.db, held.ingestion_id);
    expect(await send(week(2, { transactions }))).toMatchObject({ status: "accepted" });
    const doubled = [...transactions, ...transactions];
    expect(await send(week(3, { transactions: doubled }))).toMatchObject({ status: "held" });
  });

  it("保留の理由が増えていたら、承認しても取り込まずに知らせる", async () => {
    const held = await send(week(2, { transactions: [tx({ amount: -1 })] }));
    await send(week(1, { transactions: many(20) }));
    const first = await approve(ctx.db, held.ingestion_id);
    expect(first).toMatchObject({ status: "held" });
    expect(first.holds).toContain("2026-12 の明細が20件から1件に減っています");
    expect(await amounts()).toHaveLength(20);
    const second = await approve(ctx.db, held.ingestion_id);
    expect(second).toMatchObject({ status: "accepted", holds: first.holds });
  });

  it("破棄したものと同じ内容の再送には、破棄済みと答える", async () => {
    const input = week(1, { transactions: [tx({ amount: -1 })] });
    const held = await send(input);
    await dismiss(ctx.db, held.ingestion_id);
    expect(await send(input)).toMatchObject({ status: "rejected", duplicate: true });
  });

  it("9件以下の月の減少と、範囲の外の明細は急減とみなさない", async () => {
    await send(week(1, { transactions: many(9) }));
    expect(await send(week(2, { transactions: many(1) }))).toMatchObject({ status: "accepted" });
    await send(week(3, { transactions: many(10) }));
    const later = { range: { from: "2026-12-11", to: "2026-12-20" }, transactions: [] };
    expect(await send(week(4, later))).toMatchObject({ status: "accepted" });
    const earlier = { range: { from: "2026-12-01", to: "2026-12-09" }, transactions: [] };
    expect(await send(week(5, earlier))).toMatchObject({ status: "accepted" });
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
    const unlabeled = await send(week(3, { ...base, labels: [label(hotel, {})] }));
    expect(unlabeled.warnings.join()).toContain("removed の指定なしに消えた");
    const vanished = await send(week(4, { ...base, labels: [] }));
    expect(vanished.warnings.join()).toContain("台帳から消えた");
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
    expect(result.warnings).toEqual(["ラベル「謎」が label_definitions にありません"]);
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
    expect(vanished.warnings.join()).toContain("確定済みの指定が台帳から消えた");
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

describe("確定した指定の保護", () => {
  const base = { transactions: [hotel], label_definitions: definitions };
  const confirmed = label(hotel, { 京都旅行: "confirmed" }, { excluded: true });

  it("明細が1週だけ欠け、台帳からも消えても、明細が戻れば元どおりになる", async () => {
    await send(week(1, { ...base, labels: [confirmed] }));
    const missing = await send(week(2, { label_definitions: definitions, labels: [] }));
    expect(missing.warnings.join()).toContain("確定済みの指定が台帳から消えた");
    expect(missing.counts?.unmatched_labels).toBe(1);

    await send(
      week(3, { ...base, labels: [label(hotel, { 京都旅行: "auto" }, { excluded: true })] }),
    );
    expect(await labels()).toEqual(["架空旅館:京都旅行:confirmed"]);
    expect(await amounts()).toEqual([]);
  });

  it("摘要が変わり、同じ週に台帳からも消えたら、要確認で引き継いで警告する", async () => {
    await send(week(1, { ...base, labels: [confirmed] }));
    const renamed = { ...hotel, description: "架空旅館 本館" };
    const result = await send(week(2, { ...base, transactions: [renamed], labels: [] }));
    expect(await labels()).toEqual(["架空旅館 本館:京都旅行:needs_review"]);
    expect(result.warnings.join()).toContain("除外の指定は引き継いでいません");
  });

  it("台帳の行が新しい摘要に書き換えられたら、古い保護を片付けて知らせる", async () => {
    await send(week(1, { ...base, labels: [confirmed] }));
    const renamed = { ...hotel, description: "架空旅館 本館" };
    const next = { ...base, transactions: [renamed] };
    const moved = label(renamed, { 京都旅行: "confirmed" }, { excluded: true });
    const result = await send(week(2, { ...next, labels: [moved] }));
    expect(result.warnings).toEqual([
      "確定済みの指定を引き継ぎました（2026-12-12 架空旅館 20000円 → 2026-12-12 架空旅館 本館 20000円）",
    ]);
    expect((await send(week(3, { ...next, labels: [moved] }))).warnings).toEqual([]);
    expect(await rows(sql`select description from label_ledger`)).toEqual([
      { description: "架空旅館 本館" },
    ]);
  });

  it("古い台帳の行が残っていても、外したラベルが隣の明細へ移らない", async () => {
    const a = { ...hotel, description: "A", date: "2026-12-13" };
    const b = { ...hotel, description: "B", date: "2026-12-14" };
    const result = await send(
      week(1, {
        ...base,
        transactions: [a, b],
        labels: [label(hotel, { 旅行: "auto" }), label(a, { 旅行: "removed" })],
      }),
    );
    expect(await labels()).toEqual([]);
    expect(result.counts?.unmatched_labels).toBe(1);
  });

  describe("同じ口座・同額の明細が近くにあるとき", () => {
    const a = tx({ description: "架空鉄道A", amount: 500, date: "2026-12-12" });
    const b = tx({ description: "架空鉄道B", amount: 500, date: "2026-12-13" });
    const a2 = { ...a, description: "架空鉄道A 確定" };
    const both = { transactions: [a, b], label_definitions: definitions };
    const trip = (t: typeof a, excluded = false) => label(t, { 旅行: "confirmed" }, { excluded });

    it("片方の摘要が変わっても、もう片方の指定を引き継ぎ先と誤認しない", async () => {
      await send(week(1, { ...both, labels: [trip(a), trip(b)] }));
      await send(week(2, { ...both, transactions: [a2, b], labels: [trip(a), trip(b)] }));
      expect(await labels()).toEqual([
        "架空鉄道A 確定:旅行:needs_review",
        "架空鉄道B:旅行:confirmed",
      ]);
    });

    it("除外した片方の摘要が変わったら、集計に戻ることを知らせる", async () => {
      const excluded = [a, b].map((t) => label(t, {}, { excluded: true }));
      await send(week(1, { ...both, labels: excluded }));
      const result = await send(week(2, { ...both, transactions: [a2, b], labels: excluded }));
      expect(result.warnings.join()).toContain("除外の指定は引き継いでいません");
    });

    it.each<[string, Payload["labels"]]>([
      ["前からある指定", [trip(b)]],
      ["新しいremoved", [label(b, { 旅行: "removed" })]],
      ["新しいauto", [label(b, { 旅行: "auto" })]],
      ["別のラベルの確定", [label(b, { 京都旅行: "confirmed" })]],
    ])("明細と台帳行が1週欠けても、%sでは保護を捨てない", async (name, during) => {
      const first = name === "前からある指定" ? [trip(a), trip(b)] : [trip(a)];
      await send(week(1, { ...both, labels: first }));
      const missing = await send(week(2, { ...both, transactions: [b], labels: during }));
      expect(missing.warnings.join()).toContain("台帳から消えた");
      await send(week(3, { ...both, labels: [...during, label(a, { 旅行: "auto" })] }));
      expect(await labels()).toContain("架空鉄道A:旅行:confirmed");
    });

    it("明細が残っていて台帳の行だけ消えたら、近くの新しい確定を引き継ぎとみなさない", async () => {
      await send(week(1, { ...both, transactions: [a], labels: [trip(a)] }));
      await send(week(2, { ...both, labels: [trip(b)] }));
      expect(await labels()).toEqual(["架空鉄道A:旅行:confirmed", "架空鉄道B:旅行:confirmed"]);
    });

    it("対応する明細のない新しい行は、引き継ぎ先と認めない", async () => {
      await send(week(1, { ...both, transactions: [a], labels: [trip(a)] }));
      await send(week(2, { ...both, transactions: [], labels: [trip(b)] }));
      expect(await rows(sql`select 1 from label_ledger`)).toHaveLength(2);
    });

    it("古い行の警告が多くても、除外が外れた警告を隠さない", async () => {
      const excluded = label(a, {}, { excluded: true });
      await send(week(1, { ...both, transactions: [a], labels: [excluded] }));
      const orphans = Array.from({ length: 150 }, (_, i) =>
        label({ ...b, amount: 1000 + i }, { 旅行: "auto" }),
      );
      const next = { ...both, transactions: [a2], labels: [...orphans, excluded] };
      const { warnings } = await send(week(2, next));
      expect(warnings.join()).toContain("除外の指定は引き継いでいません");
    });

    it("除外が移っていなければ、保護を捨てない", async () => {
      await send(week(1, { ...both, transactions: [a], labels: [trip(a, true)] }));
      await send(week(2, { ...both, transactions: [a2], labels: [trip(a2)] }));
      expect(
        await rows(
          sql`select description, excluded from label_ledger order by length(description)`,
        ),
      ).toEqual([
        { description: "架空鉄道A", excluded: true },
        { description: "架空鉄道A 確定", excluded: false },
      ]);
    });

    it("6日以上離れた新しい確定は、引き継ぎとみなさない", async () => {
      const far = { ...b, date: "2026-12-18" };
      await send(week(1, { ...both, transactions: [a], labels: [trip(a)] }));
      await send(week(2, { ...both, transactions: [far], labels: [trip(far)] }));
      expect(await rows(sql`select 1 from label_ledger`)).toHaveLength(2);
    });

    it("書き換えと同時に自動へ戻されたら、確定を残して警告し続ける", async () => {
      await send(week(1, { ...both, transactions: [a], labels: [trip(a)] }));
      const rewritten = { ...both, transactions: [a2], labels: [label(a2, { 旅行: "auto" })] };
      for (const n of [2, 3]) {
        const result = await send(week(n, rewritten));
        expect(result.warnings.join()).toContain("台帳から消えた");
      }
      expect(await labels()).toEqual(["架空鉄道A 確定:旅行:auto"]);
    });

    it("指定済みの明細には、ほかの行のラベルを推測で付けない", async () => {
      const labelsOf = [label(a, { 京都旅行: "auto" }), label(b, {})];
      const result = await send(week(1, { ...both, transactions: [b], labels: labelsOf }));
      expect(result.counts).toMatchObject({ labels: 0, unmatched_labels: 1 });
    });
  });

  it("親子関係の変更を反映する", async () => {
    await send(week(1, base));
    const flat = definitions.map((d) => ({ ...d, parent: null }));
    await send(week(2, { ...base, label_definitions: flat }));
    expect(await rows(sql`select 1 from dim_labels where parent_id is not null`)).toEqual([]);
  });

  it("警告が多すぎるときは、残りの件数だけを伝える", async () => {
    const orphans = Array.from({ length: 150 }, (_, i) =>
      label({ ...hotel, amount: i + 1 }, { 旅行: "auto" }),
    );
    const { warnings } = await send(week(1, { ...base, labels: orphans }));
    expect(warnings).toHaveLength(101);
    expect(warnings.at(-1)).toBe("ほか50件の警告");
  });

  it("ラベルの定義が1週欠けても、確定を失わない", async () => {
    const entry = label(hotel, { 京都旅行: "confirmed" });
    await send(week(1, { ...base, labels: [entry] }));
    const missing = await send(week(2, { ...base, label_definitions: [], labels: [entry] }));
    expect(missing.warnings.join("\n")).toContain(
      "定義と親子関係がなくなりました：「旅行」「京都旅行」",
    );
    expect(await labels()).toEqual(["架空旅館:京都旅行:confirmed"]);
  });

  it("needs_review への格下げも防ぐ", async () => {
    await send(week(1, { ...base, labels: [label(hotel, { 旅行: "confirmed" })] }));
    await send(week(2, { ...base, labels: [label(hotel, { 旅行: "needs_review" })] }));
    expect(await labels()).toEqual(["架空旅館:旅行:confirmed"]);
  });

  it("連番が違えば、別の明細として保護する", async () => {
    const entry = label(hotel, { 旅行: "confirmed" }, { seq: 2, excluded: true });
    await send(week(1, { ...base, transactions: [hotel, hotel], labels: [entry] }));
    await send(week(2, { ...base, transactions: [hotel, hotel], labels: [] }));
    expect(
      await rows(sql`
        select t.seq, t.excluded from bridge_transaction_labels b
        join fact_transactions t on t.id = b.transaction_id
      `),
    ).toEqual([{ seq: 2, excluded: true }]);
  });

  it("除外が解除されたら警告する", async () => {
    await send(week(1, { ...base, labels: [confirmed] }));
    const result = await send(
      week(2, { ...base, labels: [label(hotel, { 京都旅行: "confirmed" })] }),
    );
    expect(result.warnings.join()).toContain("除外が解除され、集計に戻りました");
  });

  it("除外した重複の片方がなくなったら、残りの確認を促す", async () => {
    const entry = label(hotel, {}, { excluded: true });
    await send(week(1, { ...base, transactions: [hotel, hotel], labels: [entry] }));
    const result = await send(week(2, { ...base, labels: [entry] }));
    expect(result.warnings.join()).toContain("同じ内容の明細が2件から1件に減りました");
  });
});

describe("近い明細への引き継ぎ", () => {
  const settled = { ...hotel, description: "確定後の摘要", date: "2026-12-12" };
  const cancelled = { ...hotel, description: "取消", date: "2026-12-08" };

  it.each([
    ["日付順", false],
    ["逆順", true],
  ])("台帳の並び順によらず、最も近い組を選ぶ（%s）", async (_name, isReversed) => {
    const ledger = [label(cancelled, { 旅行: "auto" }), label(hotel, { 京都旅行: "confirmed" })];
    const result = await send(
      week(1, {
        transactions: [settled],
        label_definitions: definitions,
        labels: isReversed ? ledger.toReversed() : ledger,
      }),
    );
    expect(await labels()).toEqual(["確定後の摘要:京都旅行:needs_review"]);
    expect(result.counts?.unmatched_labels).toBe(1);
  });

  it("同じ近さの台帳の行が2件あれば付けない", async () => {
    const other = { ...hotel, description: "別の宿" };
    await send(
      week(1, {
        transactions: [settled],
        label_definitions: definitions,
        labels: [label(hotel, { 京都旅行: "auto" }), label(other, { 旅行: "auto" })],
      }),
    );
    expect(await labels()).toEqual([]);
  });

  it.each([
    ["5日後", { date: "2026-12-17" }, 1],
    ["6日後", { date: "2026-12-18" }, 0],
    ["別の口座", { account_name: "ほかの口座" }, 0],
    ["収入", { type: "income" as const }, 0],
  ])("%sの明細", async (_name, change, expected) => {
    const result = await send(
      week(1, {
        transactions: [{ ...settled, ...change }],
        label_definitions: definitions,
        labels: [label(hotel, { 旅行: "auto" })],
      }),
    );
    expect(result.counts?.labels).toBe(expected);
  });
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

  it("月の途中からの範囲は、その月の集計と照合しない", async () => {
    const result = await send(
      week(0, {
        range: { from: "2026-11-15", to: "2026-12-20" },
        monthly_summary: [{ month: "2026-11", type: "expense", category: "食費", amount: 9000 }],
      }),
    );
    expect(result.reconciliation).toEqual([]);
  });

  it("以前より減った月を警告する", async () => {
    const monthly = (category: string, amount: number) => ({
      month: "2026-10",
      type: "expense" as const,
      category,
      amount,
    });
    await send(week(1, { monthly_summary: [monthly("住宅", 100000), monthly("食費", 50000)] }));
    const result = await send(week(2, { monthly_summary: [monthly("食費", 50000)] }));
    expect(result.warnings).toEqual([
      "2026-10 の支出の月次集計が、150000円から50000円に減りました",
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
  ledger: await rows(sql`select * from label_ledger order by content_hash, seq`),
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
    await ctx.db.execute(sql`
      insert into label_ledger
      select 'stray', 1, date, institution_name, account_name, description, amount, type, true, '[]'
      from label_ledger limit 1
    `);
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
