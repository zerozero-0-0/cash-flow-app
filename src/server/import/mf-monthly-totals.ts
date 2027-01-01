import { sql } from "drizzle-orm";
import type { ExportPayload } from "../../shared/export-payload.ts";
import type { Db } from "../db/client.ts";

/** MFの月次集計を、届いた月だけ入れ替える。MFから取れなくなった古い月は残す */
export async function importMfMonthlyTotals(
  db: Pick<Db, "execute">,
  rawExportId: number,
  { mf_monthly_totals }: Pick<ExportPayload, "mf_monthly_totals">,
) {
  const incoming = sql`
    jsonb_to_recordset(${JSON.stringify(mf_monthly_totals)}::jsonb) as incoming(
      month text, type text, category text, amount bigint
    )`;
  // カテゴリが直されて消えた行も残らないよう、月ごと消してから入れる
  await db.execute(sql`
    delete from mf_monthly_totals where month in (select month from ${incoming})
  `);
  await db.execute(sql`
    insert into mf_monthly_totals (month, type, category, amount, raw_export_id)
    select month, type, category, amount, ${rawExportId} from ${incoming}
  `);
}
