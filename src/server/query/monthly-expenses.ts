import { sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";

/** ある月（YYYY-MM）の支出を、カテゴリごとに、金額の大きい順で返す */
export async function readMonthlyExpenses(db: Db, month: string) {
  // bigintのままだと文字列で届くので、数値に変える
  const { rows } = await db.execute<{
    category: string;
    amount: number;
    source: "detail" | "summary";
  }>(sql`
    select category, amount::float8 as amount, source
    from monthly_category_totals
    where month = ${month} and type = 'expense'
    order by amount desc, category
  `);
  return {
    /** 明細の合計（detail）か、MFの月次集計（summary）か。1つの月に混ざることはない。支出の行が1つもない月はnull */
    source: rows[0]?.source ?? null,
    categories: rows.map(({ category, amount }) => ({ category, amount })),
  };
}
