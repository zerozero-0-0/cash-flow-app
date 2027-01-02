import { useState } from "react";
import { addMonths, monthOf, toJstDate } from "../shared/date.ts";
import { MonthlyExpenses } from "./MonthlyExpenses.tsx";

export function App() {
  const [month, setMonth] = useState(() => monthOf(toJstDate(new Date())));
  return (
    <main>
      <h1>{month} の支出</h1>
      <button type="button" onClick={() => setMonth(addMonths(month, -1))}>
        前の月
      </button>
      <button type="button" onClick={() => setMonth(addMonths(month, 1))}>
        次の月
      </button>
      {/* keyを変えると作り直されるので、前の月の金額が残らない */}
      <MonthlyExpenses key={month} month={month} />
    </main>
  );
}
