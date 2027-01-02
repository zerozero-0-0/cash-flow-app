import { sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";

export type ExpensesByCategory = {
  /** 明細の合計（detail）か、MFの月次集計（summary）か。支出の行が1つもない月はnull */
  source: "detail" | "summary" | null;
  categories: { category: string; amount: number }[];
};

/** ある月（YYYY-MM）の支出を、カテゴリごとに、金額の大きい順で返す */
export async function readMonthlyExpenses(db: Db, month: string): Promise<ExpensesByCategory> {
  // 合計はbigintで、そのままだと文字列で届く。integerにすると数値で届く
  const { rows } = await db.execute<{
    category: string;
    amount: number;
    source: "detail" | "summary";
  }>(sql`
    select category, amount::integer as amount, source
    from monthly_category_totals
    where month = ${month} and type = 'expense'
    order by amount desc, category
  `);
  // 出どころは月ごとに1つで、どの行にも同じ値が入っている。行から外し、月の情報として1回だけ返す
  return {
    source: rows[0]?.source ?? null,
    categories: rows.map((row) => ({ category: row.category, amount: row.amount })),
  };
}
