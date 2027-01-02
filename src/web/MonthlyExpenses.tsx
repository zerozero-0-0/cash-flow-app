import { useEffect, useState } from "react";
import type { readMonthlyExpenses } from "../server/query/monthly-expenses.ts";

/** APIが返す形。サーバーの関数から型だけを借りるので、片方だけ変えると型チェックで気づける */
type Expenses = Awaited<ReturnType<typeof readMonthlyExpenses>>;

async function fetchExpenses(month: string): Promise<Expenses> {
  const response = await fetch(`/api/monthly-expenses/${month}`);
  if (!response.ok) throw new Error(`APIが${response.status}を返しました`);
  return response.json();
}

export function MonthlyExpenses({ month }: { month: string }) {
  const [expenses, setExpenses] = useState<Expenses | null>(null);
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
  return (
    <ul>
      {expenses.categories.map((row) => (
        <li key={row.category}>
          {row.category} {row.amount.toLocaleString("ja-JP")}円
        </li>
      ))}
    </ul>
  );
}
