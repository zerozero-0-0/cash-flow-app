import { describe, expect, it } from "vitest";
import { contentKey, coversWholeMonth, payloadSchema } from "../src/shared/payload.ts";
import { label, payload, tx } from "./helpers/payload.ts";

function issues(input: unknown): string[] {
  const result = payloadSchema.safeParse(input);
  return result.success
    ? []
    : result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
}

const trip = { name: "旅行", parent: null };

describe("payloadSchema", () => {
  it("正しいペイロードを受け入れる", () => {
    const t = tx();
    const input = payload({
      transactions: [t],
      label_definitions: [trip, { name: "京都旅行", parent: "旅行" }],
      labels: [label(t, { 京都旅行: "confirmed" })],
      monthly_summary: [{ month: "2026-11", type: "expense", category: "食費", amount: 42000 }],
      analysis: { from: "2026-12-14", to: "2026-12-20", markdown: "**食費**が増えました" },
    });
    expect(issues(input)).toEqual([]);
  });

  it("負の金額は形式としては受け入れる（取り込み時に保留する）", () => {
    expect(issues(payload({ transactions: [tx({ amount: -500 })] }))).toEqual([]);
  });

  it.each([
    ["項目の欠落", { transactions: undefined }, "transactions"],
    ["未知の項目", { comment: "おまけ" }, "comment"],
    ["別の版", { schema_version: 2 }, "schema_version"],
    ["時差のない日時", { exported_at: "2026-12-20T21:00:00" }, "exported_at"],
    ["文字列の金額", { transactions: [{ ...tx(), amount: "1,000" }] }, "transactions.0.amount"],
    ["小数の金額", { transactions: [{ ...tx(), amount: 10.5 }] }, "transactions.0.amount"],
    ["実在しない日付", { transactions: [{ ...tx(), date: "2026-02-30" }] }, "transactions.0.date"],
  ])("%sを拒む", (_name, override, path) => {
    expect(issues({ ...payload(), ...override }).join("\n")).toContain(path);
  });

  it("明細が1件抜けると、件数と合計の両方で気づく", () => {
    const complete = payload({
      transactions: [tx(), tx({ description: "架空カフェ", amount: 600 })],
    });
    const found = issues({ ...complete, transactions: complete.transactions.slice(1) });
    expect(found).toHaveLength(2);
    expect(found[0]).toContain("count が一致しません（照合値 2、明細 1）");
    expect(found[1]).toContain("expense_total が一致しません（照合値 1600、明細 600）");
  });

  it("件数が同じでも、金額が変わっていれば気づく", () => {
    expect(issues({ ...payload(), transactions: [tx({ amount: 1001 })] })).toHaveLength(1);
  });

  it("明細が0件の月も照合値を求める", () => {
    const input = payload({ range: { from: "2026-11-01", to: "2026-12-20" } });
    expect(issues(input)).toEqual([]);
    expect(issues({ ...input, month_checks: input.month_checks.slice(1) })).toEqual([
      "month_checks: 2026-11 の照合値がありません",
    ]);
  });

  it("範囲外の明細と、逆転した範囲を拒む", () => {
    expect(issues(payload({ transactions: [tx({ date: "2026-12-21" })] })).join()).toContain(
      "範囲外",
    );
    expect(
      issues(payload({ range: { from: "2026-12-20", to: "2026-12-01" }, transactions: [] })),
    ).toEqual(["range: from が to より後です"]);
  });

  it("空欄の項目は代わりの値にする", () => {
    const blank = tx({
      institution_name: null!,
      account_name: "",
      category: null!,
      subcategory: null!,
    });
    const parsed = payloadSchema.parse(payload({ transactions: [blank] }));
    expect(parsed.transactions[0]).toMatchObject({
      institution_name: "不明",
      account_name: "不明",
      category: "未分類",
      subcategory: "未分類",
    });
  });

  it.each(["\0", "\ud800"])("保存できない文字 %j を拒む", (character) => {
    const found = issues(payload({ transactions: [tx({ description: `店${character}` })] }));
    expect(found).toEqual(["transactions.0.description: 使えない文字が含まれています"]);
  });

  it("書き出した日より後と、長すぎる期間を拒む", () => {
    const at = (from: string, to: string) =>
      issues({ ...payload(), range: { from, to }, transactions: [] });
    expect(at("2026-12-01", "2026-12-21")).toEqual(["range: to が書き出した日より後です"]);
    expect(at("2026-12-01", "9999-12-31")).toEqual(["range: to が書き出した日より後です"]);
    expect(at("2024-11-30", "2026-12-20")).toEqual(["range: 期間が24か月を超えています"]);
  });

  it.each([
    ["2023-12", 0],
    ["2023-11", 1],
    ["2027-01", 1],
    ["9999-12", 1],
  ])("月次集計の月 %s", (month, expected) => {
    const monthly_summary = [{ month, type: "expense" as const, category: "食費", amount: 1 }];
    expect(issues(payload({ monthly_summary }))).toHaveLength(expected);
  });

  it("全角・半角だけが違うラベル名は同じとみなす", () => {
    const names = ["ＡＢＣ", "ABC"].map((name) => ({ name, parent: null }));
    expect(issues(payload({ label_definitions: names })).join()).toContain("2回定義");
  });

  it("ラベルの重複、未定義の親、循環を拒む", () => {
    expect(issues(payload({ label_definitions: [trip, trip] })).join()).toContain("2回定義");
    expect(
      issues(payload({ label_definitions: [{ name: "京都旅行", parent: "旅行" }] })).join(),
    ).toContain("定義されていません");
    const cycle = [
      { name: "A", parent: "B" },
      { name: "B", parent: "A" },
    ];
    expect(issues(payload({ label_definitions: cycle })).join()).toContain("循環");
  });

  it("同じ明細への二重の指定を拒む", () => {
    const entry = label(tx(), { 旅行: "auto" });
    expect(issues(payload({ labels: [entry, entry] })).join()).toContain("同じ明細への指定");
    expect(issues(payload({ labels: [entry, { ...entry, seq: 2 }] }))).toEqual([]);
  });
});

describe("contentKey", () => {
  it("全角半角と空白の揺れを同じとみなし、カテゴリの違いは無視する", () => {
    expect(contentKey(tx({ description: "ＡＢＣ　ストア", category: "日用品" }))).toBe(
      contentKey(tx({ description: "ABC  ストア" })),
    );
    expect(contentKey(tx({ amount: 999 }))).not.toBe(contentKey(tx()));
  });
});

describe("coversWholeMonth", () => {
  const range = { from: "2026-10-15", to: "2026-12-20" };
  it.each([
    ["2026-10", false],
    ["2026-11", true],
    ["2026-12", true],
    ["2027-01", false],
  ])("%s → %s", (month, expected) => {
    expect(coversWholeMonth(range, month, "2026-12-20")).toBe(expected);
  });

  it("当月でも、書き出した日より前で途切れていれば不足とみなす", () => {
    expect(coversWholeMonth(range, "2026-12", "2026-12-25")).toBe(false);
  });
});
