import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const id = () => bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity();
const yen = () => bigint({ mode: "number" }).notNull();

/** 1行＝1回の受信。受信した本文の原本で、ほかの表はここから作り直せる */
export const rawExports = pgTable(
  "raw_exports",
  {
    id: id(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    status: text({ enum: ["accepted", "held", "rejected"] }).notNull(),
    // jsonbはキー順と重複キーを失うため、本文のまま残す
    body: text().notNull(),
    bodySha256: text("body_sha256").notNull(),
    result: jsonb().notNull(),
    // 以下は形式の検証に通った受信だけが持つ
    exportId: text("export_id"),
    exportedAt: timestamp("exported_at", { withTimezone: true }),
    rangeFrom: date("range_from"),
    rangeTo: date("range_to"),
  },
  (table) => [
    // 拒否されたものは、同じexport_idで直して送り直せる
    uniqueIndex("raw_exports_export_id_key")
      .on(table.exportId)
      .where(sql`${table.status} <> 'rejected'`),
    check("raw_exports_status_check", sql`${table.status} in ('accepted', 'held', 'rejected')`),
    check(
      "raw_exports_metadata_check",
      sql`${table.status} = 'rejected' or (${table.exportId} is not null and ${table.exportedAt} is not null and ${table.rangeFrom} is not null and ${table.rangeTo} is not null)`,
    ),
    check("raw_exports_range_check", sql`${table.rangeFrom} <= ${table.rangeTo}`),
    // 未来の日まで受信済みとみなすと、明細の欠けた月に気づけない
    check(
      "raw_exports_range_to_check",
      sql`${table.rangeTo} <= (${table.exportedAt} at time zone 'Asia/Tokyo')::date`,
    ),
  ],
);

/** 1行＝1口座 */
export const accounts = pgTable(
  "accounts",
  {
    id: id(),
    institutionName: text("institution_name").notNull(),
    name: text().notNull(),
  },
  (table) => [unique("accounts_name_key").on(table.institutionName, table.name)],
);

/** 1行＝カテゴリとサブカテゴリの組み合わせ1つ */
export const categories = pgTable(
  "categories",
  {
    id: id(),
    category: text().notNull(),
    subcategory: text().notNull(),
  },
  (table) => [unique("categories_name_key").on(table.category, table.subcategory)],
);

/** 1行＝1回きりの出来事（京都旅行、忘年会2026など）。正本はMuseの台帳にある */
export const events = pgTable(
  "events",
  {
    id: id(),
    name: text().notNull(),
    /** 出来事の種類（旅行、飲み会など）。同じ種類のイベントをまとめて集計するために使う */
    kind: text().notNull(),
  },
  (table) => [unique("events_name_key").on(table.name)],
);

/** 1行＝1明細 */
export const transactions = pgTable(
  "transactions",
  {
    /**
     * 内容から計算するID（UUID v5）。MFの明細にはIDがないため、自分で作る。
     * 材料は、日付、金融機関、口座、摘要、MFの元の金額、種別と、それらがすべて同じ明細の中で何件目か。
     * 例: 同じ日に同じ店で500円を2回払うと、1件目と2件目で違うIDになる。
     * 内容が同じなら、取り込み直しても同じIDになる。カテゴリは後から直されるので、材料に含めない
     */
    id: uuid().primaryKey(),
    rawExportId: bigint("raw_export_id", { mode: "number" })
      .notNull()
      .references(() => rawExports.id),
    date: date().notNull(),
    accountId: bigint("account_id", { mode: "number" })
      .notNull()
      .references(() => accounts.id),
    categoryId: bigint("category_id", { mode: "number" })
      .notNull()
      .references(() => categories.id),
    description: text().notNull(),
    /** お金の向きは符号ではなくtypeで表す。支出も正の数で入る */
    amount: yen(),
    type: text({ enum: ["expense", "income"] }).notNull(),
    /**
     * この明細を集計から外すか。支出でも収入でもないもの（口座間の移動、チャージ）と、
     * 二重計上になるもの（カードの引き落とし）に付ける。Museではなく固定ルールで決める
     */
    isExcluded: boolean("is_excluded").notNull().default(false),
    /** どの出来事の明細か。合計が重複しないよう、1明細に1つまで */
    eventId: bigint("event_id", { mode: "number" }).references(() => events.id),
    /**
     * イベントの判断を本人が確定したか。確定したものは、Museの未確定の判断では変えない。
     * event_idが空でtrueなら、「どのイベントでもない」と本人が決めた明細
     */
    isEventConfirmed: boolean("is_event_confirmed").notNull().default(false),
  },
  (table) => [
    index("transactions_date_idx").on(table.date),
    check("transactions_type_check", sql`${table.type} in ('expense', 'income')`),
  ],
);

/** 1行＝月×収支×カテゴリの合計1つ。MFの計算値で、月の初日からの明細がない古い月の表示と、明細の検算に使う */
export const mfMonthlyTotals = pgTable(
  "mf_monthly_totals",
  {
    month: text().notNull(),
    type: text({ enum: ["expense", "income"] }).notNull(),
    category: text().notNull(),
    amount: yen(),
    rawExportId: bigint("raw_export_id", { mode: "number" })
      .notNull()
      .references(() => rawExports.id),
  },
  (table) => [
    primaryKey({ columns: [table.month, table.type, table.category] }),
    check("mf_monthly_totals_month_check", sql`${table.month} ~ '^\\d{4}-(0[1-9]|1[0-2])$'`),
    check("mf_monthly_totals_type_check", sql`${table.type} in ('expense', 'income')`),
  ],
);

/** 1行＝1つの期間の分析文 */
export const analyses = pgTable(
  "analyses",
  {
    id: id(),
    rawExportId: bigint("raw_export_id", { mode: "number" })
      .notNull()
      .references(() => rawExports.id),
    periodFrom: date("period_from").notNull(),
    periodTo: date("period_to").notNull(),
    /** 分析の本文。Museが書いたMarkdownの文章 */
    body: text().notNull(),
  },
  (table) => [
    unique("analyses_period_key").on(table.rawExportId, table.periodFrom, table.periodTo),
    check("analyses_period_check", sql`${table.periodFrom} <= ${table.periodTo}`),
  ],
);
