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
  ])("%s → %s", (month, expected) => {
    expect(coversWholeMonth(range, month, "2026-12-20")).toBe(expected);
  });

  it("当月でも、書き出した日より前で途切れていれば不足とみなす", () => {
    expect(coversWholeMonth(range, "2026-12", "2026-12-25")).toBe(false);
  });
});
