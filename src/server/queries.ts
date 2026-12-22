import { type SQL, sql } from "drizzle-orm";
import { lastDayOf, monthOf, monthsBetween } from "../shared/date.ts";
import type { Db } from "./db/client.ts";
import type { IngestResult } from "./ingest/types.ts";

/** 週1回の受信が1回抜けたと言える日数 */
const STALE_AFTER_DAYS = 8;
const DAY_MS = 86_400_000;

type Type = "expense" | "income";
/** 金額の出どころ。意味は v_monthly_categories を参照。missing はデータのない月 */
export type Source = "detail" | "summary" | "partial" | "missing";

async function select<Row extends Record<string, unknown>>(db: Db, query: SQL): Promise<Row[]> {
  return (await db.execute(query)).rows as Row[];
}

/** 最終受信日を含む月は、その日までの明細しかない。月末まで受信済みならnull */
function provisionalMonth(lastDay: string | null): string | null {
  if (!lastDay) return null;
  const month = monthOf(lastDay);
  return lastDay < lastDayOf(month) ? month : null;
}

async function readLastDay(db: Db): Promise<string | null> {
  const [row] = await select<{ last_day: string | null }>(
    db,
    sql`select to_char(max(range_to), 'YYYY-MM-DD') as last_day from ingestions where status = 'accepted'`,
  );
  return row?.last_day ?? null;
}

export async function getStatus(db: Db, now: Date) {
  const [latest] = await select<{ received_at: string; result: IngestResult }>(
    db,
    sql`
      select to_json(received_at) #>> '{}' as received_at, result
      from ingestions where status = 'accepted'
      order by exported_at desc limit 1
    `,
  );
  // 承認できるのは採用済みより新しい保留だけ。人が破棄したもの（理由がholdsにある拒否）は知らせない
  const problems = await select<{ id: number; status: "held" | "rejected"; reasons: string[] }>(
    db,
    sql`
      with latest as (
        select id, exported_at from ingestions
        where status = 'accepted' order by exported_at desc limit 1
      )
      select i.id::float8 as id, i.status,
        case i.status when 'held' then i.result -> 'holds' else i.result -> 'errors' end as reasons
      from ingestions i left join latest on true
      where latest.id is null and i.status = 'held'
        or i.status = 'held' and i.exported_at > latest.exported_at
        or i.status = 'rejected' and i.id > coalesce((select max(id) from ingestions where status = 'accepted'), 0)
          and jsonb_array_length(i.result -> 'errors') > 0
      -- 保留は人の操作が必要なため、拒否が続いても埋もれないようにする
      order by i.status = 'held' desc, i.id desc limit 5
    `,
  );
  const [review] = await select<{ n: number }>(
    db,
    sql`
      select count(*)::int as n from v_transactions t
      where exists (
        select 1 from bridge_transaction_labels b
        where b.transaction_id = t.id and b.status = 'needs_review'
      )
    `,
  );
  const receivedAt = latest?.received_at ?? null;
  return {
    receivedAt,
    lastDay: await readLastDay(db),
    isStale:
      receivedAt !== null && now.getTime() - Date.parse(receivedAt) > STALE_AFTER_DAYS * DAY_MS,
    warnings: latest?.result.warnings ?? [],
    /** 最後に取り込めた受信より後に、保留・拒否されたもの */
    problems,
    needsReview: review?.n ?? 0,
  };
}

/** 明細を受信した月。全日程（最終受信日を含む月は、その日まで）が揃えばdetail、一部ならpartial */
async function readReceivedMonths(db: Db, months: string[]) {
  if (months.length === 0) return new Map<string, Source>();
  const rows = await select<{ month: string; source: "detail" | "partial" }>(
    db,
    sql`
      with covered as (
        select range_agg(daterange(range_from, range_to, '[]')) as days, max(range_to) as last_day
        from ingestions where status = 'accepted'
      ),
      months as (
        select m::date as first_day, (m + interval '1 month - 1 day')::date as last_day
        from generate_series(${`${months[0]}-01`}::timestamp, ${`${months.at(-1)}-01`}::timestamp, '1 month') m
      )
      select to_char(m.first_day, 'YYYY-MM') as month,
        case
          when c.days @> daterange(m.first_day, least(m.last_day, c.last_day), '[]') then 'detail'
          else 'partial'
        end as source
      from months m cross join covered c
      where m.first_day <= c.last_day and c.days && daterange(m.first_day, m.last_day, '[]')
    `,
  );
  return new Map<string, Source>(rows.map((row) => [row.month, row.source]));
}

export async function getMonths(db: Db) {
  const rows = await select<{
    month: string;
    type: Type;
    category: string;
    amount: number;
    source: Source;
  }>(
    db,
    sql`
      select month, type, category, amount::float8 as amount, source
      from v_monthly_categories order by month, type, amount desc, category
    `,
  );
  const byMonth = Map.groupBy(rows, (row) => row.month);
  const lastDay = await readLastDay(db);
  const first = rows[0]?.month;
  // 当月の明細がまだなくても、当月まで並べる
  const last = [rows.at(-1)?.month, lastDay && monthOf(lastDay)].filter(Boolean).toSorted().at(-1);
  const range = first && last ? monthsBetween(first, last) : [];
  const received = await readReceivedMonths(db, range);
  const months = range.map((month) => {
    const inMonth = byMonth.get(month) ?? [];
    const side = (type: Type) => {
      const categories = inMonth.filter((row) => row.type === type);
      return {
        total: categories.reduce((sum, row) => sum + row.amount, 0),
        // 受信済みで本当に0円の月と、データのない月を区別する
        source: categories[0]?.source ?? received.get(month) ?? "missing",
        categories: categories.map(({ category, amount }) => ({ category, amount })),
      };
    };
    return { month, expense: side("expense"), income: side("income") };
  });
  return { months, provisionalMonth: provisionalMonth(lastDay) };
}

export type TransactionRow = {
  id: number;
  date: string;
  type: Type;
  amount: number;
  description: string;
  category: string;
  subcategory: string;
  account: string;
  labels: { id: number; name: string; status: "auto" | "confirmed" | "needs_review" }[];
};

const listTransactions = (db: Db, where: SQL) =>
  select<TransactionRow>(
    db,
    sql`
      select t.id::float8 as id, to_char(t.date, 'YYYY-MM-DD') as date, t.type,
        t.amount::float8 as amount, t.description, t.category, t.subcategory,
        case when t.account_name = t.institution_name then t.account_name
          else t.institution_name || ' ' || t.account_name end as account,
        coalesce((
          select jsonb_agg(
            jsonb_build_object('id', l.id, 'name', l.name, 'status', b.status) order by l.name
          )
          from bridge_transaction_labels b join dim_labels l on l.id = b.label_id
          where b.transaction_id = t.id
        ), '[]') as labels
      from v_transactions t
      where ${where}
      order by t.date desc, t.id desc
    `,
  );

/** 1か月分の支出の明細 */
export const getExpenses = (db: Db, month: string) =>
  listTransactions(
    db,
    sql`
      t.type = 'expense'
      and t.date between ${`${month}-01`}::date and ${lastDayOf(month)}::date
    `,
  );

export async function getIncome(db: Db) {
  const kinds = await select<{ month: string; salary: number; other: number }>(
    db,
    sql`
      select month,
        coalesce(sum(amount) filter (where income_kind = 'salary'), 0)::float8 as salary,
        coalesce(sum(amount) filter (where income_kind = 'other'), 0)::float8 as other
      from v_transactions where type = 'income' group by month
    `,
  );
  const byMonth = new Map(kinds.map((row) => [row.month, row]));
  const { months, provisionalMonth: provisional } = await getMonths(db);
  return {
    months: months.map(({ month, income: { total, source } }) => {
      // 月次集計で代用した月では内訳がわからない
      const isKnown = source === "detail" || source === "partial";
      return {
        month,
        source,
        total,
        salary: isKnown ? (byMonth.get(month)?.salary ?? 0) : null,
        other: isKnown ? (byMonth.get(month)?.other ?? 0) : null,
      };
    }),
    provisionalMonth: provisional,
    transactions: await listTransactions(db, sql`t.type = 'income'`),
  };
}

export const getLabels = (db: Db) =>
  select<{
    id: number;
    name: string;
    parentId: number | null;
    isDefined: boolean;
    expense: number;
    income: number;
    count: number;
    from: string | null;
    to: string | null;
  }>(
    db,
    // ラベル×明細の全組をEXISTSで調べると数年分で1分を超えるため、先に重複のない組を作る
    sql`
      with pairs as (
        select distinct tree.ancestor_id, b.transaction_id
        from v_label_tree tree
        join bridge_transaction_labels b on b.label_id = tree.descendant_id
      )
      select l.id::float8 as id, l.name, l.parent_id::float8 as "parentId",
        l.is_defined as "isDefined",
        coalesce(sum(t.amount) filter (where t.type = 'expense'), 0)::float8 as expense,
        coalesce(sum(t.amount) filter (where t.type = 'income'), 0)::float8 as income,
        count(t.id)::int as count,
        to_char(min(t.date), 'YYYY-MM-DD') as "from",
        to_char(max(t.date), 'YYYY-MM-DD') as "to"
      from dim_labels l
      left join pairs on pairs.ancestor_id = l.id
      left join v_transactions t on t.id = pairs.transaction_id
      group by l.id
      order by max(t.date) desc nulls last, l.name
    `,
  );

/** 指定したラベルか、その子孫が付いた明細 */
export const getLabelTransactions = (db: Db, id: number) =>
  listTransactions(
    db,
    sql`
      exists (
        select 1 from bridge_transaction_labels b
        join v_label_tree tree on tree.descendant_id = b.label_id
        where b.transaction_id = t.id and tree.ancestor_id = ${id}
      )
    `,
  );

export const getAnalyses = (db: Db) =>
  select<{ id: number; from: string; to: string; createdAt: string; markdown: string }>(
    db,
    sql`
      select a.id::float8 as id, to_char(a.period_from, 'YYYY-MM-DD') as "from",
        to_char(a.period_to, 'YYYY-MM-DD') as "to",
        to_json(i.exported_at) #>> '{}' as "createdAt", a.markdown
      from analyses a join ingestions i on i.id = a.ingestion_id
      order by i.exported_at desc limit 53
    `,
  );
