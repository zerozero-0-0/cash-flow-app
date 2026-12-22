import { type SQL, sql } from "drizzle-orm";
import { lastDayOf, monthOf, monthsBetween } from "../shared/date.ts";
import type { Db } from "./db/client.ts";
import type { IngestResult } from "./ingest/types.ts";

/** 週1回の受信が1回抜けたと言える日数 */
const STALE_AFTER_DAYS = 8;
const DAY_MS = 86_400_000;

type Type = "expense" | "income";
/** 金額の出どころ。意味は v_monthly_categories を参照 */
export type Source = "detail" | "summary" | "partial";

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
  const problems = await select<{ id: number; status: "held" | "rejected"; reasons: string[] }>(
    db,
    sql`
      select id::float8 as id, status,
        case status when 'held' then result -> 'holds' else result -> 'errors' end as reasons
      from ingestions
      where status <> 'accepted'
        and id > coalesce((
          select id from ingestions where status = 'accepted' order by exported_at desc limit 1
        ), 0)
      order by ingestions.id desc limit 5
    `,
  );
  const [review] = await select<{ n: number }>(
    db,
    sql`
      select count(distinct transaction_id)::int as n
      from bridge_transaction_labels where status = 'needs_review'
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
  const first = rows[0]?.month;
  const last = rows.at(-1)?.month;
  // 明細が1件もない月も、0円の月として並べる
  const months = (first && last ? monthsBetween(first, last) : []).map((month) => {
    const inMonth = byMonth.get(month) ?? [];
    const side = (type: Type) => {
      const categories = inMonth.filter((row) => row.type === type);
      return {
        total: categories.reduce((sum, row) => sum + row.amount, 0),
        source: categories[0]?.source ?? null,
        categories: categories.map(({ category, amount }) => ({ category, amount })),
      };
    };
    return { month, expense: side("expense"), income: side("income") };
  });
  return { months, provisionalMonth: provisionalMonth(await readLastDay(db)) };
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
  listTransactions(db, sql`t.type = 'expense' and t.month = ${month}`);

export async function getIncome(db: Db) {
  const months = await select<{
    month: string;
    source: Source;
    total: number;
    /** 月次集計で代用した月では内訳がわからず、nullになる */
    salary: number | null;
    other: number | null;
  }>(
    db,
    sql`
      with totals as (
        select month, source, sum(amount) as total
        from v_monthly_categories where type = 'income' group by month, source
      ),
      kinds as (
        select month,
          coalesce(sum(amount) filter (where income_kind = 'salary'), 0) as salary,
          coalesce(sum(amount) filter (where income_kind = 'other'), 0) as other
        from v_transactions where type = 'income' group by month
      )
      select t.month, t.source, t.total::float8 as total,
        case when t.source <> 'summary' then k.salary::float8 end as salary,
        case when t.source <> 'summary' then k.other::float8 end as other
      from totals t left join kinds k on k.month = t.month
      order by t.month
    `,
  );
  return { months, transactions: await listTransactions(db, sql`t.type = 'income'`) };
}

/** 指定したラベルか、その子孫が付いた明細。JOINと違い、複数付いていても1回だけ数える */
const hasLabel = (labelId: SQL) => sql`
  exists (
    select 1 from bridge_transaction_labels b
    join v_label_tree tree on tree.descendant_id = b.label_id
    where b.transaction_id = t.id and tree.ancestor_id = ${labelId}
  )
`;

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
    sql`
      select l.id::float8 as id, l.name, l.parent_id::float8 as "parentId",
        l.is_defined as "isDefined",
        coalesce(sum(t.amount) filter (where t.type = 'expense'), 0)::float8 as expense,
        coalesce(sum(t.amount) filter (where t.type = 'income'), 0)::float8 as income,
        count(t.id)::int as count,
        to_char(min(t.date), 'YYYY-MM-DD') as "from",
        to_char(max(t.date), 'YYYY-MM-DD') as "to"
      from dim_labels l
      left join v_transactions t on ${hasLabel(sql`l.id`)}
      group by l.id
      order by max(t.date) desc nulls last, l.name
    `,
  );

export const getLabelTransactions = (db: Db, id: number) =>
  listTransactions(db, hasLabel(sql`${id}`));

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
