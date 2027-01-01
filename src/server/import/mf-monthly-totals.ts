import { sql } from "drizzle-orm";
import type { ExportPayload } from "../../shared/export-payload.ts";
import type { Db } from "../db/client.ts";

/**
 * 今回届いた月の月次集計を入れ替える。今回届かなかった月は、前回までの値を残す。
 * 途中で失敗すると届いた月が消えたままになるため、トランザクションの中で呼ぶ
 */
export async function importMfMonthlyTotals(
  db: Pick<Db, "execute">,
  rawExportId: number,
  { mf_monthly_totals }: Pick<ExportPayload, "mf_monthly_totals">,
) {
  const incoming = sql`
    jsonb_to_recordset(${JSON.stringify(mf_monthly_totals)}::jsonb) as incoming(
      month text, type text, category text, amount bigint
    )`;
  // 前回まであって今回はないカテゴリの行も消えるよう、月ごと消してから入れる
  await db.execute(sql`
    delete from mf_monthly_totals where month in (select month from ${incoming})
  `);
  await db.execute(sql`
    insert into mf_monthly_totals (month, type, category, amount, raw_export_id)
    select month, type, category, amount, ${rawExportId} from ${incoming}
  `);
}
