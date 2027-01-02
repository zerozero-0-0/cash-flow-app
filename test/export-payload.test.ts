import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { exportPayloadSchema } from "../src/shared/export-payload.ts";
import { transactionIds } from "../src/shared/transaction-id.ts";
import { payload, transaction } from "./helpers/payload.ts";

const transactionId = "00000000-0000-5000-8000-000000000001";

/** 問題のあった場所の一覧。なければ空 */
const problems = (input: unknown) =>
  exportPayloadSchema.safeParse(input).error?.issues.map((issue) => issue.path.join(".")) ?? [];

it("仕様書の例を受け入れる", () => {
  const markdown = readFileSync(new URL("../docs/export-format.md", import.meta.url), "utf8");
  const example = /```json\n(.*?)```/s.exec(markdown)![1]!;
  expect(problems(JSON.parse(example))).toEqual([]);
});

it("内容が同じ明細も、何件目かで違うidなら受け入れる", () => {
  const [first, second] = transactionIds([transaction(), transaction()]);
  const transactions = [transaction({ id: first }), transaction({ id: second })];
  expect(problems(payload({ transactions }))).toEqual([]);
});

it("送る期間より古い明細にも、判断を付けられる", () => {
  const input = payload({
    events: [{ name: "京都旅行", kind: "旅行" }],
    annotations: [
      {
        transaction_id: transactionId,
        event: "京都旅行",
        is_event_confirmed: true,
        category: "衣服・美容",
      },
    ],
  });
  expect(problems(input)).toEqual([]);
});

it("期間の末日は、日本時間で書き出した日まで受け入れる", () => {
  const range = { from: "2026-12-01", to: "2026-12-21" };
  expect(problems(payload({ range, exported_at: "2026-12-20T15:00:00Z" }))).toEqual([]);
  expect(problems(payload({ range, exported_at: "2026-12-20T14:59:59Z" }))).toEqual(["range"]);
});

it.each([
  [
    "内容と合わないid",
    payload({ transactions: [transaction({ id: transactionId })] }),
    "transactions.0.id",
  ],
  ["2000年より前の日時", payload({ exported_at: "0999-01-01T00:00:00Z" }), "exported_at"],
  [
    "2000年より前の月",
    payload({
      mf_monthly_totals: [{ month: "1999-12", type: "expense", category: "食費", amount: 1 }],
    }),
    "mf_monthly_totals.0.month",
  ],
  [
    "書き出した日より後の分析",
    payload({ analyses: [{ from: "2026-12-14", to: "2026-12-21", body: "架空" }] }),
    "analyses.0",
  ],
  [
    "明細の中の知らない項目",
    payload({ transactions: [{ ...transaction(), memo: "" } as never] }),
    "transactions.0",
  ],
  ["日時でない文字列", payload({ exported_at: "abc" }), "exported_at"],
  [
    "大文字のid",
    payload({ transactions: [transaction({ id: "00000000-0000-5000-8000-00000000000A" })] }),
    "transactions.0.id",
  ],
  ["知らない項目", { ...payload(), comment: "おまけ" }, ""],
  ["項目の欠落", { ...payload(), events: undefined }, "events"],
  ["別の版", { ...payload(), schema_version: 2 }, "schema_version"],
  ["時差のない日時", payload({ exported_at: "2026-12-20T21:00:00" }), "exported_at"],
  [
    "小数の金額",
    payload({ transactions: [transaction({ amount: 10.5 })] }),
    "transactions.0.amount",
  ],
  [
    "実在しない日付",
    payload({
      range: { from: "2026-01-01", to: "2026-12-20" },
      transactions: [transaction({ date: "2026-02-30" })],
    }),
    "transactions.0.date",
  ],
  [
    "NUL文字",
    payload({ transactions: [transaction({ description: "\0" })] }),
    "transactions.0.description",
  ],
  [
    "逆転した期間",
    payload({ range: { from: "2026-12-20", to: "2026-12-01" }, transactions: [] }),
    "range",
  ],
  [
    "書き出した日より後の期間",
    payload({ range: { from: "2026-12-01", to: "2026-12-21" } }),
    "range",
  ],
  [
    "期間外の明細",
    payload({ transactions: [transaction({ date: "2026-11-30" })] }),
    "transactions.0.date",
  ],
  [
    "内容が同じ2件目なのに、1件目と同じid",
    payload({ transactions: [transaction(), transaction()] }),
    "transactions.1.id",
  ],
  [
    "同じ名前のイベント",
    payload({
      events: [
        { name: "京都旅行", kind: "旅行" },
        { name: "京都旅行", kind: "国内旅行" },
      ],
    }),
    "events.1",
  ],
  [
    "一覧にないイベント",
    payload({
      annotations: [
        {
          transaction_id: transactionId,
          event: "京都 旅行",
          is_event_confirmed: false,
          category: null,
        },
      ],
    }),
    "annotations.0.event",
  ],
  ...["化粧品", "未分類"].map((category): [string, unknown, string] => [
    `判断のカテゴリ「${category}」`,
    payload({
      annotations: [
        { transaction_id: transactionId, event: null, is_event_confirmed: false, category },
      ],
    }),
    "annotations.0.category",
  ]),
  [
    "同じ明細への2つの判断",
    payload({
      annotations: [true, false].map((confirmed) => ({
        transaction_id: transactionId,
        event: null,
        is_event_confirmed: confirmed,
        category: null,
      })),
    }),
    "annotations.1",
  ],
  [
    "同じ月次集計",
    payload({
      mf_monthly_totals: [1, 2].map((amount) => ({
        month: "2026-11",
        type: "expense" as const,
        category: "食費",
        amount,
      })),
    }),
    "mf_monthly_totals.1",
  ],
  [
    "逆転した分析期間",
    payload({ analyses: [{ from: "2026-12-20", to: "2026-12-14", body: "架空" }] }),
    "analyses.0",
  ],
  [
    "同じ期間の分析文",
    payload({
      analyses: ["架空1", "架空2"].map((body) => ({
        from: "2026-12-14",
        to: "2026-12-20",
        body,
      })),
    }),
    "analyses.1",
  ],
])("%sを拒む", (_name, input, path) => {
  expect(problems(input)).toEqual([path]);
});
