import { sql } from "drizzle-orm";
import type { ExportPayload } from "../../shared/export-payload.ts";
import type { Db } from "../db/client.ts";

/**
 * 明細にイベントを付ける。判断は毎回すべて届くので、受信した期間より古い明細にも反映する。
 * 明細を取り込んだ後に、同じトランザクションの中で呼ぶ
 */
export async function importEvents(
  db: Pick<Db, "execute">,
  { events, annotations }: Pick<ExportPayload, "events" | "annotations">,
) {
  const incomingEvents = sql`
    jsonb_to_recordset(${JSON.stringify(events)}::jsonb) as incoming(name text, kind text)`;
  const incoming = sql`
    jsonb_to_recordset(${JSON.stringify(annotations)}::jsonb) as incoming(
      transaction_id uuid, event text, is_event_confirmed boolean
    )`;

  await db.execute(sql`
    insert into events (name, kind)
    select name, kind from ${incomingEvents}
    on conflict (name) do update set kind = excluded.kind
  `);
  // 前回までに確定した明細は、今回も確定した判断が届いたときだけ変える。
  // 未確定の明細は、判断が届かなければイベントなしに戻す
  await db.execute(sql`
    update transactions
    set event_id = events.id, is_event_confirmed = coalesce(incoming.is_event_confirmed, false)
    from transactions as current
    left join ${incoming} on incoming.transaction_id = current.id
    left join events on events.name = incoming.event
    where transactions.id = current.id
      and (incoming.is_event_confirmed or not current.is_event_confirmed)
  `);
  // 名前を変えたイベントの、古い名前の行が残らないようにする
  await db.execute(sql`
    delete from events
    where not exists (select 1 from ${incomingEvents} where incoming.name = events.name)
      and not exists (select 1 from transactions where transactions.event_id = events.id)
  `);

  const kept = await db.execute<{ id: string }>(sql`
    select transactions.id
    from transactions
    left join ${incoming} on incoming.transaction_id = transactions.id
    where transactions.is_event_confirmed and incoming.is_event_confirmed is not true
    order by transactions.id
  `);
  const missing = await db.execute<{ id: string }>(sql`
    select incoming.transaction_id as id
    from ${incoming}
    where incoming.is_event_confirmed
      and not exists (select 1 from transactions where transactions.id = incoming.transaction_id)
    order by incoming.transaction_id
  `);
  return {
    /** 前回までに確定したのに、今回は未確定で届いたか、届かなかった明細。確定した内容のまま残した */
    keptTransactionIds: kept.rows.map((row) => row.id),
    /** 今回、確定した判断が届いたのに、DBにない明細。MFで内容が直されてidが変わると起きる */
    missingTransactionIds: missing.rows.map((row) => row.id),
  };
}
