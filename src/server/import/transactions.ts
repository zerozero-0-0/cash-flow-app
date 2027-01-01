import { sql } from "drizzle-orm";
import type { ExportPayload } from "../../shared/export-payload.ts";
import type { Db } from "../db/client.ts";

/**
 * 受信した期間の明細を、受信した内容に合わせる。期間の外の明細には触らない。
 * 途中で失敗しても半端に残らないよう、トランザクションの中で呼ぶ
 */
export async function importTransactions(
  db: Pick<Db, "execute">,
  rawExportId: number,
  { range, transactions }: Pick<ExportPayload, "range" | "transactions">,
) {
  const incoming = sql`
    jsonb_to_recordset(${JSON.stringify(transactions)}::jsonb) as incoming(
      id uuid, date date, institution_name text, account_name text, description text,
      amount bigint, type text, category text, subcategory text, is_excluded boolean
    )`;

  await db.execute(sql`
    insert into accounts (institution_name, name)
    select distinct institution_name, account_name from ${incoming}
    on conflict do nothing
  `);
  await db.execute(sql`
    insert into categories (category, subcategory)
    select distinct category, subcategory from ${incoming}
    on conflict do nothing
  `);
  // MFで消えたか、内容が直されてidが変わった明細を消す
  await db.execute(sql`
    delete from transactions
    where date between ${range.from} and ${range.to}
      and not exists (select 1 from ${incoming} where incoming.id = transactions.id)
  `);
  // 全部消して入れ直すと、確定済みのイベントも消える。同じidの行は残し、変わりうる列だけを更新する
  await db.execute(sql`
    insert into transactions (
      id, raw_export_id, date, account_id, category_id, description, amount, type, is_excluded
    )
    select
      incoming.id, ${rawExportId}, incoming.date, accounts.id, categories.id,
      incoming.description, incoming.amount, incoming.type, incoming.is_excluded
    from ${incoming}
    join accounts
      on accounts.institution_name = incoming.institution_name
      and accounts.name = incoming.account_name
    join categories
      on categories.category = incoming.category
      and categories.subcategory = incoming.subcategory
    on conflict (id) do update set
      raw_export_id = excluded.raw_export_id,
      category_id = excluded.category_id,
      is_excluded = excluded.is_excluded
  `);
}
