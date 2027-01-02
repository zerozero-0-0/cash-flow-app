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
  // マイナスのカテゴリ（返金のほうが多い月）は円グラフに描けないので、一覧にだけ出す
  const drawable = expenses.categories.filter((row) => row.amount > 0);
  return (
    <>
      <ExpensesPieChart categories={drawable} />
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
