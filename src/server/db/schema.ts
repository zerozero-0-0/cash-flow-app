import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const id = () => bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity();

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
