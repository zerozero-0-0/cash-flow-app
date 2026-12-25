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
export const ingestions = pgTable(
  "ingestions",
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
  (t) => [
    // 拒否されたものは、同じexport_idで直して送り直せる
    uniqueIndex("ingestions_export_id_key")
      .on(t.exportId)
      .where(sql`${t.status} <> 'rejected'`),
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
