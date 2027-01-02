import { z } from "zod";
import { toJstDate } from "./date.ts";
import { transactionIds } from "./transaction-id.ts";

const text = z
  .string()
  .refine((s) => !s.includes("\0") && s.isWellFormed(), "PostgreSQLに保存できない文字があります");
// 一意索引に入るので、PostgreSQLの索引の上限を超えない長さにする
const name = text.min(1).max(200);
const date = z.iso.date().refine((s) => s >= "2000-01-01", "2000年以降の日付にしてください");
const yen = z.int();
const type = z.enum(["expense", "income"]);
// 大文字を許すと、DBでは同じIDなのに文字列では違い、重複を見逃す
const transactionId = z
  .uuid({ version: "v5" })
  .refine((s) => s === s.toLowerCase(), "小文字で書いてください");

const transaction = z.strictObject({
  id: transactionId,
  date,
  institution_name: name,
  account_name: name,
  description: text,
  amount: yen,
  type,
  category: name,
  subcategory: name,
  is_excluded: z.boolean(),
});

/** MFの支出の大項目。「未分類」は、付け直す先にならないので入れない */
const EXPENSE_CATEGORIES = [
  "食費",
  "日用品",
  "趣味・娯楽",
  "交際費",
  "交通費",
  "衣服・美容",
  "健康・医療",
  "自動車",
  "教養・教育",
  "特別な支出",
  "現金・カード",
  "水道・光熱費",
  "通信費",
  "住宅",
  "税・社会保障",
  "保険",
  "その他",
];

const annotation = z.strictObject({
  transaction_id: transactionId,
  event: name.nullable(),
  is_event_confirmed: z.boolean(),
  category: z.enum(EXPENSE_CATEGORIES, "MFの支出の大項目から選ぶか、nullにしてください").nullable(),
});

const mfMonthlyTotal = z.strictObject({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "YYYY-MM形式で指定してください")
    .refine((s) => s >= "2000-01", "2000年以降の月にしてください"),
  type,
  category: name,
  amount: yen,
});

const shape = z.strictObject({
  schema_version: z.literal(1),
  export_id: name,
  exported_at: z.iso
    .datetime({ offset: true })
    .refine((s) => s >= "2000", "2000年以降の日時にしてください"),
  script_sha256: z.string().regex(/^[0-9a-f]{64}$/, "SHA-256の16進64文字で指定してください"),
  range: z.strictObject({ from: date, to: date }),
  transactions: z.array(transaction),
  events: z.array(z.strictObject({ name, kind: name })),
  annotations: z.array(annotation),
  mf_monthly_totals: z.array(mfMonthlyTotal),
  analyses: z.array(z.strictObject({ from: date, to: date, body: text.min(1) })),
});

/** Museのスクリプトが送るJSON。仕様は docs/export-format.md */
// superRefineは形式が違っても実行され、壊れた日時で例外になるため、transformを使う
export const exportPayloadSchema = shape.transform((payload, context) => {
  // エラーは通知やログにも出すため、店名などの値を含めない
  const report = (message: string, ...path: (string | number)[]) =>
    context.addIssue({ code: "custom", message, path });
  const reportDuplicates = (field: string, keys: string[]) => {
    const seen = new Set<string>();
    keys.forEach((key, index) => {
      if (seen.has(key)) report("同じものが2回あります", field, index);
      seen.add(key);
    });
  };
  const { range, transactions, events, annotations, mf_monthly_totals, analyses } = payload;

  if (range.from > range.to) report("fromがtoより後です", "range");
  const exportedOn = toJstDate(new Date(payload.exported_at));
  if (range.to > exportedOn) {
    report("toが書き出した日より後です", "range");
  }
  analyses.forEach(({ from, to }, index) => {
    if (from > to) report("fromがtoより後です", "analyses", index);
    if (to > exportedOn) report("toが書き出した日より後です", "analyses", index);
  });

  const expectedIds = transactionIds(transactions);
  transactions.forEach((row, index) => {
    if (row.id !== expectedIds[index]) report("idが内容と合いません", "transactions", index, "id");
    if (row.date < range.from || row.date > range.to) {
      report("rangeの範囲外の明細です", "transactions", index, "date");
    }
  });
  const eventNames = new Set(events.map((event) => event.name));
  annotations.forEach(({ event }, index) => {
    if (event !== null && !eventNames.has(event)) {
      report("eventsにないイベントです", "annotations", index, "event");
    }
  });

  reportDuplicates(
    "events",
    events.map((event) => event.name),
  );
  reportDuplicates(
    "annotations",
    annotations.map((row) => row.transaction_id),
  );
  reportDuplicates(
    "mf_monthly_totals",
    mf_monthly_totals.map((row) => JSON.stringify([row.month, row.type, row.category])),
  );
  reportDuplicates(
    "analyses",
    analyses.map(({ from, to }) => `${from}/${to}`),
  );
  return payload;
});

export type ExportPayload = z.infer<typeof exportPayloadSchema>;
