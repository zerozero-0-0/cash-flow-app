import { count } from "drizzle-orm";
import { addMonths, lastDayOf, monthOf, monthsBetween, toJstDate } from "../shared/date.ts";
import type { Payload } from "../shared/payload.ts";
import { connect } from "./db/client.ts";
import { ingestions } from "./db/schema.ts";
import { requireEnv } from "./env.ts";
import { ingest } from "./ingest/ingest.ts";

type Transaction = Payload["transactions"][number];

// 毎回同じ架空データになるよう、種を固定した乱数を使う
let state = 20261222;
const random = () => {
  state = (state * 1103515245 + 12345) % 2147483648;
  return state / 2147483648;
};
const between = (min: number, max: number, step = 1) =>
  Math.round((min + random() * (max - min)) / step) * step;

const BANK = { institution_name: "みどり銀行", account_name: "普通預金" };
const CARD = { institution_name: "あおぞらカード", account_name: "あおぞらカード" };

type Habit = Pick<Transaction, "category" | "subcategory" | "description"> & {
  times: number;
  range: [number, number, number?];
};
const HABITS: Habit[] = [
  {
    category: "食費",
    subcategory: "食料品",
    description: "架空スーパー",
    times: 8,
    range: [1200, 5200],
  },
  { category: "食費", subcategory: "外食", description: "架空食堂", times: 5, range: [800, 3800] },
  {
    category: "日用品",
    subcategory: "ドラッグストア",
    description: "架空ドラッグ",
    times: 3,
    range: [400, 3200],
  },
  {
    category: "交通費",
    subcategory: "電車",
    description: "架空鉄道",
    times: 4,
    range: [200, 1800, 10],
  },
  {
    category: "趣味・娯楽",
    subcategory: "映画・音楽・ゲーム",
    description: "架空シネマ",
    times: 2,
    range: [1500, 6000, 100],
  },
  {
    category: "衣服・美容",
    subcategory: "衣服",
    description: "架空洋品店",
    times: 1,
    range: [3000, 15000, 10],
  },
  {
    category: "交際費",
    subcategory: "飲み会",
    description: "架空酒場",
    times: 1,
    range: [3000, 7000, 100],
  },
  {
    category: "健康・医療",
    subcategory: "フィットネス",
    description: "架空ジム",
    times: 1,
    range: [7700, 7700],
  },
  {
    category: "通信費",
    subcategory: "携帯電話",
    description: "架空モバイル",
    times: 1,
    range: [2980, 2980],
  },
  {
    category: "水道・光熱費",
    subcategory: "電気代",
    description: "架空電力",
    times: 1,
    range: [5000, 13000],
  },
  {
    category: "教養・教育",
    subcategory: "書籍",
    description: "架空書店",
    times: 1,
    range: [900, 4800, 10],
  },
];

const day = (month: string, n: number) => `${month}-${String(n).padStart(2, "0")}`;

function monthOfTransactions(month: string): Transaction[] {
  const last = Number(lastDayOf(month).slice(-2));
  const rows: Transaction[] = [
    {
      ...BANK,
      date: day(month, 25),
      type: "income",
      amount: 320000,
      category: "収入",
      subcategory: "給与",
      description: "架空商事 給与",
    },
    {
      ...BANK,
      date: day(month, 27),
      type: "expense",
      amount: 88000,
      category: "住宅",
      subcategory: "家賃・地代",
      description: "架空不動産",
    },
    {
      ...CARD,
      date: day(month, 10),
      type: "income",
      amount: between(50, 900),
      category: "収入",
      subcategory: "その他入金",
      description: "ポイント還元",
    },
  ];
  for (const { times, range, ...habit } of HABITS) {
    for (let i = 0; i < times; i += 1) {
      rows.push({
        ...CARD,
        ...habit,
        date: day(month, between(1, last)),
        type: "expense",
        amount: between(...range),
      });
    }
  }
  return rows;
}

const spend = (
  date: string,
  category: string,
  subcategory: string,
  description: string,
  amount: number,
): Transaction => ({
  ...CARD,
  date,
  type: "expense",
  category,
  subcategory,
  description,
  amount,
});

const sum = (rows: Transaction[], type: Transaction["type"]) =>
  rows.filter((t) => t.type === type).reduce((total, t) => total + t.amount, 0);
const label = (t: Transaction, name: string, status: "confirmed" | "auto" | "needs_review") => {
  const { category: _category, subcategory: _subcategory, ...identity } = t;
  return { ...identity, seq: 1, excluded: false, extra_labels: [{ name, status }] };
};

function build(now: Date): Payload {
  const today = toJstDate(now);
  const thisMonth = monthOf(today);
  const months = monthsBetween(day(addMonths(thisMonth, -23), 1), today);
  const kyoto = addMonths(thisMonth, -1);
  const taiwan = addMonths(thisMonth, -4);
  const trips = {
    京都旅行: [
      spend(day(addMonths(kyoto, -1), 8), "交通費", "電車", "架空新幹線", 27940),
      spend(day(kyoto, 14), "特別な支出", "旅行", "架空旅館", 38000),
      spend(day(kyoto, 14), "食費", "外食", "架空湯豆腐", 6400),
      spend(day(kyoto, 15), "趣味・娯楽", "旅行", "架空寺 拝観料", 1200),
    ],
    台湾旅行: [
      spend(day(addMonths(taiwan, -1), 3), "交通費", "飛行機", "架空航空", 46800),
      spend(day(taiwan, 11), "特別な支出", "旅行", "架空大飯店", 52000),
      spend(day(taiwan, 12), "食費", "外食", "架空小籠包", 4300),
    ],
  };
  const all = [...months.flatMap(monthOfTransactions), ...Object.values(trips).flat()]
    .filter((t) => t.date <= today)
    .toSorted((a, b) => a.date.localeCompare(b.date));

  const range = { from: day(addMonths(thisMonth, -5), 1), to: today };
  const transactions = all.filter((t) => t.date >= range.from);
  return {
    schema_version: 1,
    export_id: `seed-${today}`,
    exported_at: now.toISOString(),
    script_sha256: "0".repeat(64),
    range,
    transactions,
    month_checks: monthsBetween(range.from, range.to).map((month) => {
      const rows = transactions.filter((t) => monthOf(t.date) === month);
      return {
        month,
        count: rows.length,
        expense_total: sum(rows, "expense"),
        income_total: sum(rows, "income"),
      };
    }),
    label_definitions: [
      { name: "旅行", parent: null },
      { name: "京都旅行", parent: "旅行" },
      { name: "台湾旅行", parent: "旅行" },
    ],
    labels: Object.entries(trips).flatMap(([name, rows]) =>
      rows
        .filter((t) => t.date <= today)
        .map((t, i) => label(t, name, i === rows.length - 1 ? "needs_review" : "confirmed")),
    ),
    monthly_summary: [
      ...Map.groupBy(all, (t) => JSON.stringify([monthOf(t.date), t.type, t.category])),
    ].map(([key, rows]) => {
      const [month, type, category] = JSON.parse(key) as [string, Transaction["type"], string];
      return { month, type, category, amount: sum(rows, type) };
    }),
    analysis: {
      from: day(thisMonth, 1),
      to: today,
      markdown:
        "## 今月の傾向（架空データ）\n\n- **食費**は、外食の回数が先月と同じくらいです。\n- 旅行の支払いは落ち着きました。\n\n来月は年払いの支出がないか確認してください。",
    },
  };
}

if (process.env.AUTH_MODE !== "none") {
  throw new Error("架空データは、AUTH_MODE=none の開発環境にだけ投入できます");
}
const databaseUrl = requireEnv("DATABASE_URL");
// 受信した原本は消せないため、空の本番DBに誤って入れると取り返しがつかない
if (!["127.0.0.1", "localhost"].includes(new URL(databaseUrl).hostname)) {
  throw new Error("架空データは、このマシンの開発用DBにだけ投入できます");
}
const { db, close } = connect(databaseUrl);
try {
  const [row] = await db.select({ n: count() }).from(ingestions);
  if (row!.n > 0) throw new Error("受信データがすでにあるため、架空データを投入しません");
  const now = new Date();
  const result = await ingest(db, JSON.stringify(build(now)), now);
  console.log(
    `${result.status}: ${JSON.stringify(result.counts)}`,
    ...result.errors,
    ...result.warnings,
  );
} finally {
  await close();
}
