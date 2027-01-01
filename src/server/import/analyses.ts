import { sql } from "drizzle-orm";
import type { ExportPayload } from "../../shared/export-payload.ts";
import type { Db } from "../db/client.ts";

/** 分析文を足す。同じ期間の古い分析文も消さずに残す */
export async function importAnalyses(
  db: Pick<Db, "execute">,
  rawExportId: number,
  { analyses }: Pick<ExportPayload, "analyses">,
) {
  await db.execute(sql`
    insert into analyses (raw_export_id, period_from, period_to, markdown)
    select ${rawExportId}, "from", "to", markdown
    from jsonb_to_recordset(${JSON.stringify(analyses)}::jsonb) as incoming(
      "from" date, "to" date, markdown text
    )
  `);
}
