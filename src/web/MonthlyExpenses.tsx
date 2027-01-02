import { useEffect, useState } from "react";
import type { ExpensesByCategory } from "../server/query/monthly-expenses.ts";
import { ExpensesPieChart } from "./ExpensesPieChart.tsx";
import { yen } from "./format.ts";

async function fetchExpenses(month: string): Promise<ExpensesByCategory> {
  const response = await fetch(`/api/monthly-expenses/${month}`);
  if (!response.ok) throw new Error(`APIが${response.status}を返しました`);
  return response.json();
}

export function MonthlyExpenses({ month }: { month: string }) {
  const [expenses, setExpenses] = useState<ExpensesByCategory | null>(null);
  const [hasFailed, setHasFailed] = useState(false);

  useEffect(() => {
    fetchExpenses(month)
      .then(setExpenses)
      .catch(() => setHasFailed(true));
  }, [month]);

  // ログインの期限が切れたときもここに来る。再読み込みすると、ログイン画面に移る
  if (hasFailed) return <p>読み込めませんでした。ページを再読み込みしてください。</p>;
  if (!expenses) return <p>読み込み中</p>;
  if (expenses.categories.length === 0) return <p>この月の支出はありません。</p>;
  // 返金が多くて0円以下になったカテゴリは、円グラフに描けない
  const drawable = expenses.categories.filter((row) => row.amount > 0);
  return (
    <>
      <ExpensesPieChart categories={drawable} />
      {drawable.length < expenses.categories.length && (
        <p>0円以下のカテゴリは、円グラフとその合計に入れていません。</p>
      )}
      <ul>
        {expenses.categories.map((row) => (
          <li key={row.category}>
            {row.category} {yen(row.amount)}
          </li>
        ))}
      </ul>
    </>
  );
}
