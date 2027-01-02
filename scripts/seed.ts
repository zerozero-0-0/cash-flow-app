// 開発用のDBに、架空のデータを入れる
import { addMonths, monthOf, monthsBetween, toJstDate } from "../src/shared/date.ts";
import type { ExportPayload } from "../src/shared/export-payload.ts";
import { transactionIds } from "../src/shared/transaction-id.ts";
import { connect } from "../src/server/db/client.ts";
import { rawExports } from "../src/server/db/schema.ts";
import { requireEnv } from "../src/server/env.ts";
import { receiveExport } from "../src/server/import/receive-export.ts";

/** 毎月の明細: 日、収支、摘要、金額、カテゴリ、サブカテゴリ */
const MONTHLY_ITEMS = [
  ["01", "expense", "架空不動産", 78000, "住宅", "家賃"],
  ["03", "expense", "架空スーパー", 14200, "食費", "食料品"],
  ["05", "expense", "架空鉄道", 8600, "交通費", "電車"],
  ["08", "expense", "架空モバイル", 2980, "通信費", "携帯電話"],
  ["10", "expense", "架空電力", 7400, "水道・光熱費", "電気代"],
  ["12", "expense", "架空シネマ", 5200, "趣味・娯楽", "映画・音楽・ゲーム"],
  ["14", "expense", "架空ドラッグ", 3100, "日用品", "ドラッグストア"],
  ["17", "expense", "架空食堂", 9800, "食費", "外食"],
  ["20", "expense", "架空洋品店", 12000, "衣服・美容", "衣服"],
  ["22", "expense", "架空酒場", 6500, "交際費", "飲み会"],
  ["25", "income", "架空商事 給与", 320000, "収入", "給与"],
] as const;

const today = toJstDate(new Date());
const thisMonth = monthOf(today);
const firstDetailMonth = addMonths(thisMonth, -6);
const range = { from: `${firstDetailMonth}-01`, to: today };

// グラフで月の違いが見えるよう、支出の金額を月と明細ごとに0.8〜1.2倍にする
const varyAmount = (amount: number, monthIndex: number, itemIndex: number) =>
  Math.round(amount * (0.8 + ((monthIndex * 3 + itemIndex) % 5) / 10));

const transactions = monthsBetween(range.from, range.to)
  .flatMap((month, monthIndex) =>
    MONTHLY_ITEMS.map(([day, type, description, amount, category, subcategory], itemIndex) => ({
      date: `${month}-${day}`,
      institution_name: "みどり銀行",
      account_name: "普通",
      description,
      amount: type === "income" ? amount : varyAmount(amount, monthIndex, itemIndex),
      type,
      category,
      subcategory,
      is_excluded: false,
    })),
  )
  .filter((transaction) => transaction.date <= today);
const ids = transactionIds(transactions);

// 明細が取れない古い月の代わり
const mfMonthlyTotals = monthsBetween(
  `${addMonths(firstDetailMonth, -5)}-01`,
  `${addMonths(firstDetailMonth, -1)}-01`,
).flatMap((month) => [
  { month, type: "expense" as const, category: "住宅", amount: 78000 },
  { month, type: "expense" as const, category: "食費", amount: 31000 },
  { month, type: "income" as const, category: "収入", amount: 320000 },
]);

const payload: ExportPayload = {
  schema_version: 1,
  export_id: "seed",
  exported_at: new Date().toISOString(),
  script_sha256: "0".repeat(64),
  range,
  transactions: transactions.map((transaction, index) =>
    Object.assign(transaction, { id: ids[index]! }),
  ),
  events: [],
  annotations: [],
  mf_monthly_totals: mfMonthlyTotals,
  analyses: [],
};

const { db, close } = connect(requireEnv("DATABASE_URL"));
try {
  // 本物のデータに架空のデータを混ぜないため、空のDBにだけ入れる
  if ((await db.$count(rawExports)) > 0) throw new Error("DBにデータがあるので、入れませんでした");
  const received = await receiveExport(db, JSON.stringify(payload));
  if (received.status !== "accepted") throw new Error(JSON.stringify(received.result));
  console.log(`${range.from}から${range.to}までの、架空の明細を入れました`);
} finally {
  await close();
}
