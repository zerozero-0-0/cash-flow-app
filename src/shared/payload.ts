import { z } from "zod";
import { addMonths, lastDayOf, monthOf, monthsBetween, toJstDate } from "./date.ts";

const MAX_RANGE_MONTHS = 24;
const MAX_SUMMARY_MONTHS = 36;
const MAX_TRANSACTIONS = 20_000;

/** 全角・半角や空白の揺れを吸収する */
export const normalize = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim();

/** NUL文字と片割れのサロゲートはPostgreSQLに保存できない */
const string = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((s) => !s.includes("\0") && s.isWellFormed(), "使えない文字が含まれています");
const text = string(500).min(1);
/** 1件の空欄で週次の送信全体が止まらないよう、空なら代わりの値にする */
const textOr = (fallback: string) =>
  string(500)
    .nullable()
    .transform((s) => s || fallback);
const labelName = text.transform(normalize);
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "YYYY-MM形式で指定してください");
const date = z.iso.date().refine((s) => s >= "2000-01-01", "2000年以降の日付を指定してください");
const yen = z.number().int();
const type = z.enum(["expense", "income"]);

/** MEの明細にはIDがないため、この6項目で明細を特定する */
const identity = {
  date,
  institution_name: textOr("不明"),
  account_name: textOr("不明"),
  description: textOr(""),
  amount: yen,
  type,
};

const transaction = z.strictObject({
  ...identity,
  category: textOr("未分類"),
  subcategory: textOr("未分類"),
});

const labelEntry = z.strictObject({
  ...identity,
  /** 6項目がすべて同じ明細が複数あるときの、transactions内での順番（1から） */
  seq: z.number().int().min(1).max(MAX_TRANSACTIONS),
  excluded: z.boolean(),
  extra_labels: z
    .array(
      z.strictObject({
        name: labelName,
        status: z.enum(["auto", "confirmed", "needs_review", "removed"]),
      }),
    )
    .max(50),
});

const shape = z.strictObject({
  schema_version: z.literal(1),
  export_id: text,
  exported_at: z.iso.datetime({ offset: true }),
  script_sha256: z.string().regex(/^[0-9a-f]{64}$/, "SHA-256の16進64文字で指定してください"),
  range: z.strictObject({ from: date, to: date }),
  month_checks: z
    .array(
      z.strictObject({
        month,
        count: z.number().int().min(0),
        expense_total: yen,
        income_total: yen,
      }),
    )
    .max(MAX_RANGE_MONTHS + 1),
  transactions: z.array(transaction).max(MAX_TRANSACTIONS),
  label_definitions: z
    .array(z.strictObject({ name: labelName, parent: labelName.nullable() }))
    .max(2_000),
  labels: z.array(labelEntry).max(50_000),
  monthly_summary: z.array(z.strictObject({ month, type, category: text, amount: yen })).max(5_000),
  analysis: z.strictObject({ from: date, to: date, markdown: string(50_000).min(1) }).nullable(),
});

type Shape = z.infer<typeof shape>;
type Report = (message: string, ...path: (string | number)[]) => void;

function reportDuplicates(keys: string[], message: string, field: string, report: Report) {
  const seen = new Set<string>();
  keys.forEach((key, index) => {
    if (seen.has(key)) report(message, field, index);
    seen.add(key);
  });
}

/** 期間が正しいときだけ true。月ごとの照合は期間が正しくなければ意味がない */
function checkRange({ range, exported_at, transactions }: Shape, report: Report): boolean {
  if (range.from > range.to) {
    report("from が to より後です", "range");
    return false;
  }
  if (range.to > toJstDate(new Date(exported_at))) {
    report("to が書き出した日より後です", "range");
    return false;
  }
  if (monthOf(range.from) < addMonths(monthOf(range.to), -MAX_RANGE_MONTHS)) {
    report(`期間が${MAX_RANGE_MONTHS}か月を超えています`, "range");
    return false;
  }
  transactions.forEach((t, index) => {
    if (t.date < range.from || t.date > range.to) {
      report("range の範囲外の明細です", "transactions", index, "date");
    }
  });
  return true;
}

/** 送信元で数えた件数・合計と突き合わせ、転記中の欠落や改変を見つける */
function checkMonths({ range, transactions, month_checks }: Shape, report: Report) {
  reportDuplicates(
    month_checks.map((c) => c.month),
    "同じ月が2回あります",
    "month_checks",
    report,
  );

  const actuals = new Map(
    monthsBetween(range.from, range.to).map((m) => [
      m,
      { count: 0, expense_total: 0, income_total: 0 },
    ]),
  );
  for (const t of transactions) {
    const actual = actuals.get(monthOf(t.date));
    if (!actual) continue;
    actual.count += 1;
    actual[`${t.type}_total`] += t.amount;
  }

  const given = new Set(month_checks.map((c) => c.month));
  for (const m of actuals.keys()) {
    if (!given.has(m)) report(`${m} の照合値がありません`, "month_checks");
  }
  month_checks.forEach((check, index) => {
    const actual = actuals.get(check.month);
    if (!actual) {
      report("range に含まれない月です", "month_checks", index);
      return;
    }
    for (const key of ["count", "expense_total", "income_total"] as const) {
      if (check[key] === actual[key]) continue;
      report(
        `${check.month} の ${key} が一致しません（照合値 ${check[key]}、明細 ${actual[key]}）`,
        "month_checks",
        index,
        key,
      );
    }
  });
}

function checkLabelDefinitions({ label_definitions }: Shape, report: Report) {
  reportDuplicates(
    label_definitions.map((d) => d.name),
    "同じラベルが2回定義されています",
    "label_definitions",
    report,
  );

  const parents = new Map(label_definitions.map((d) => [d.name, d.parent]));
  label_definitions.forEach(({ name, parent }, index) => {
    if (parent !== null && !parents.has(parent)) {
      report(`親ラベル「${parent}」が定義されていません`, "label_definitions", index, "parent");
      return;
    }
    const visited = new Set([name]);
    for (let current = parent; current; current = parents.get(current) ?? null) {
      if (visited.has(current)) {
        report("親子関係が循環しています", "label_definitions", index, "parent");
        return;
      }
      visited.add(current);
    }
  });
}

function checkLabels({ labels }: Shape, report: Report) {
  reportDuplicates(
    labels.map((l) => identityKey(l, l.seq)),
    "同じ明細への指定が2回あります",
    "labels",
    report,
  );
  labels.forEach(({ extra_labels }, index) => {
    if (new Set(extra_labels.map((l) => l.name)).size !== extra_labels.length) {
      report("同じラベルが2回付いています", "labels", index, "extra_labels");
    }
  });
}

function checkSummaryAndAnalysis(
  { exported_at, monthly_summary, analysis }: Shape,
  report: Report,
) {
  // 離れた月が1行混ざるだけで、画面がその間の全部の月を並べてしまう
  const newest = monthOf(toJstDate(new Date(exported_at)));
  const oldest = addMonths(newest, -MAX_SUMMARY_MONTHS);
  monthly_summary.forEach((s, index) => {
    if (s.month < oldest || s.month > newest) {
      report("書き出した月より後か、古すぎる月です", "monthly_summary", index, "month");
    }
  });
  reportDuplicates(
    monthly_summary.map((s) => JSON.stringify([s.month, s.type, s.category])),
    "同じ月・収支・カテゴリが2回あります",
    "monthly_summary",
    report,
  );
  if (analysis && analysis.from > analysis.to) report("from が to より後です", "analysis");
}

export const payloadSchema = shape.superRefine((payload, ctx) => {
  const report: Report = (message, ...path) => ctx.addIssue({ code: "custom", message, path });
  if (checkRange(payload, report)) checkMonths(payload, report);
  checkLabelDefinitions(payload, report);
  checkLabels(payload, report);
  checkSummaryAndAnalysis(payload, report);
});

export type Payload = z.infer<typeof payloadSchema>;
export type TransactionIdentity = Pick<
  Payload["transactions"][number],
  "date" | "institution_name" | "account_name" | "description" | "amount" | "type"
>;

/** 明細の内容だけから作るキー。カテゴリは後から直されるため含めない */
export function contentKey(t: TransactionIdentity): string {
  return JSON.stringify([
    t.date,
    normalize(t.institution_name),
    normalize(t.account_name),
    normalize(t.description),
    t.amount,
    t.type,
  ]);
}

export function identityKey(t: TransactionIdentity, seq: number): string {
  return `${contentKey(t)}#${seq}`;
}

/** range が月の全日程（当月なら書き出した日まで）を覆っているか */
export function coversWholeMonth(
  range: Payload["range"],
  targetMonth: string,
  exportedOn: string,
): boolean {
  if (targetMonth > monthOf(exportedOn)) return false;
  const last = lastDayOf(targetMonth);
  return range.from <= `${targetMonth}-01` && range.to >= (last < exportedOn ? last : exportedOn);
}
