import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const id = () => bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity();
const yen = () => bigint({ mode: "number" }).notNull();

/** 1行＝1回の受信。受信した本文の原本で、ほかの表はここから作り直せる */
export const ingestions = pgTable(
  "ingestions",
  {
    id: id(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    status: text({ enum: ["accepted", "held", "rejected"] }).notNull(),
    // jsonbはキー順と重複キーを失い、NUL文字を含むと保存できないため、本文のまま残す
    body: text().notNull(),
    bodySha256: text("body_sha256").notNull(),
    result: jsonb().notNull(),
    // 以下は形式の検証に通った受信だけが持つ
    exportId: text("export_id"),
    exportedAt: timestamp("exported_at", { withTimezone: true }),
    rangeFrom: date("range_from"),
    rangeTo: date("range_to"),
    scriptSha256: text("script_sha256"),
  },
  (t) => [
    // 拒否されたものは、同じexport_idで直して送り直せる
    uniqueIndex("ingestions_export_id_key")
      .on(t.exportId)
      .where(sql`${t.status} <> 'rejected'`),
    index("ingestions_status_exported_at_idx").on(t.status, t.exportedAt),
    check("ingestions_status_check", sql`${t.status} in ('accepted', 'held', 'rejected')`),
    check(
      "ingestions_metadata_check",
      sql`${t.status} = 'rejected' or (${t.exportId} is not null and ${t.exportedAt} is not null and ${t.rangeFrom} is not null and ${t.rangeTo} is not null)`,
    ),
    check("ingestions_range_check", sql`${t.rangeFrom} <= ${t.rangeTo}`),
    // 未来の日まで受信済みとみなすと、明細の欠けた月に気づけない
    check(
      "ingestions_range_to_check",
      sql`${t.rangeTo} <= (${t.exportedAt} at time zone 'Asia/Tokyo')::date`,
    ),
  ],
);

/** 1行＝1口座 */
export const dimAccounts = pgTable(
  "dim_accounts",
  {
    id: id(),
    institutionName: text("institution_name").notNull(),
    name: text().notNull(),
  },
  (t) => [unique("dim_accounts_key").on(t.institutionName, t.name)],
);

/** 1行＝カテゴリとサブカテゴリの組み合わせ1つ */
export const dimCategories = pgTable(
  "dim_categories",
  {
    id: id(),
    category: text().notNull(),
    subcategory: text().notNull(),
  },
  (t) => [unique("dim_categories_key").on(t.category, t.subcategory)],
);

/** 1行＝1ラベル。正本はMuseの台帳にある */
export const dimLabels = pgTable(
  "dim_labels",
  {
    id: id(),
    name: text().notNull(),
    parentId: bigint("parent_id", { mode: "number" }).references((): AnyPgColumn => dimLabels.id, {
      onDelete: "set null",
    }),
    /** Museのラベル一覧に載っているか。載っていないのに使われたラベルはfalse */
    isDefined: boolean("is_defined").notNull(),
  },
  (t) => [
    unique("dim_labels_name_key").on(t.name),
    index("dim_labels_parent_id_idx").on(t.parentId),
    check("dim_labels_parent_check", sql`${t.parentId} <> ${t.id}`),
  ],
);

/** 1行＝1明細 */
export const factTransactions = pgTable(
  "fact_transactions",
  {
    id: id(),
    ingestionId: bigint("ingestion_id", { mode: "number" })
      .notNull()
      .references(() => ingestions.id),
    // MEの明細にはIDがないため、内容のハッシュと同一内容の中での連番で識別する
    contentHash: text("content_hash").notNull(),
    seq: integer().notNull(),
    date: date().notNull(),
    accountId: bigint("account_id", { mode: "number" })
      .notNull()
      .references(() => dimAccounts.id),
    categoryId: bigint("category_id", { mode: "number" })
      .notNull()
      .references(() => dimCategories.id),
    description: text().notNull(),
    amount: yen(),
    type: text({ enum: ["expense", "income"] }).notNull(),
    /** 二重計上などで集計から外す明細 */
    excluded: boolean().notNull().default(false),
  },
  (t) => [
    unique("fact_transactions_key").on(t.contentHash, t.seq),
    index("fact_transactions_date_idx").on(t.date),
    check("fact_transactions_type_check", sql`${t.type} in ('expense', 'income')`),
    check("fact_transactions_seq_check", sql`${t.seq} >= 1`),
  ],
);

/** 1行＝明細とラベルの組み合わせ1つ */
export const bridgeTransactionLabels = pgTable(
  "bridge_transaction_labels",
  {
    transactionId: bigint("transaction_id", { mode: "number" })
      .notNull()
      .references(() => factTransactions.id, { onDelete: "cascade" }),
    labelId: bigint("label_id", { mode: "number" })
      .notNull()
      .references(() => dimLabels.id),
    status: text({ enum: ["auto", "confirmed", "needs_review"] }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.transactionId, t.labelId] }),
    index("bridge_transaction_labels_label_id_idx").on(t.labelId),
    check(
      "bridge_transaction_labels_status_check",
      sql`${t.status} in ('auto', 'confirmed', 'needs_review')`,
    ),
  ],
);

/**
 * 1行＝1明細への指定。確定の保護を反映した台帳で、対応する明細が今ないものも残す。
 * 明細が一時的に消えたり摘要が変わったりしても、確定した内容を失わないために使う
 */
export const labelLedger = pgTable(
  "label_ledger",
  {
    contentHash: text("content_hash").notNull(),
    seq: integer().notNull(),
    date: date().notNull(),
    institutionName: text("institution_name").notNull(),
    accountName: text("account_name").notNull(),
    description: text().notNull(),
    amount: yen(),
    type: text({ enum: ["expense", "income"] }).notNull(),
    excluded: boolean().notNull(),
    labels: jsonb()
      .$type<{ name: string; status: "auto" | "confirmed" | "needs_review" }[]>()
      .notNull(),
  },
  (t) => [primaryKey({ columns: [t.contentHash, t.seq] })],
);

/** 1行＝月×収支×カテゴリ。MEの集計値で、明細のない月の表示と検証に使う */
export const factMonthlySummaries = pgTable(
  "fact_monthly_summaries",
  {
    month: text().notNull(),
    type: text({ enum: ["expense", "income"] }).notNull(),
    category: text().notNull(),
    amount: yen(),
    ingestionId: bigint("ingestion_id", { mode: "number" })
      .notNull()
      .references(() => ingestions.id),
  },
  (t) => [
    primaryKey({ columns: [t.month, t.type, t.category] }),
    check("fact_monthly_summaries_month_check", sql`${t.month} ~ '^\\d{4}-(0[1-9]|1[0-2])$'`),
    check("fact_monthly_summaries_type_check", sql`${t.type} in ('expense', 'income')`),
  ],
);

/** 1行＝1回分の分析文 */
export const analyses = pgTable(
  "analyses",
  {
    id: id(),
    ingestionId: bigint("ingestion_id", { mode: "number" })
      .notNull()
      .references(() => ingestions.id),
    periodFrom: date("period_from").notNull(),
    periodTo: date("period_to").notNull(),
    markdown: text().notNull(),
  },
  (t) => [
    unique("analyses_ingestion_id_key").on(t.ingestionId),
    check("analyses_period_check", sql`${t.periodFrom} <= ${t.periodTo}`),
  ],
);
