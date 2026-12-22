import type { ReactNode } from "react";
import type { Transactions } from "./api.ts";
import { longDate, monthName, signedYen, yen } from "./format.ts";

export function Loading({ error }: { error: string | null }) {
  return error ? (
    <p className="notice critical" role="alert">
      {error}
    </p>
  ) : (
    <p className="muted">読み込んでいます…</p>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => (
  <p className="panel muted">{children}</p>
);

const SOURCE_NOTES = {
  detail: null,
  summary:
    "明細が揃っていないため、マネーフォワード MEの月次集計を表示しています。除外の指定は反映されません。",
  partial: "この月は、受信した一部の明細だけの金額です。",
  missing: "この月のデータはありません。",
} as const;

export const sourceNote = (source: keyof typeof SOURCE_NOTES) => SOURCE_NOTES[source];

type MonthPickerProps = { months: string[]; value: string; onChange: (month: string) => void };

export function MonthPicker({ months, value, onChange }: MonthPickerProps) {
  const index = months.indexOf(value);
  const previous = months[index - 1];
  const next = months[index + 1];
  return (
    <div className="month-picker">
      <button
        type="button"
        aria-label="前の月"
        disabled={!previous}
        onClick={() => previous && onChange(previous)}
      >
        ←
      </button>
      <select aria-label="月" value={value} onChange={(event) => onChange(event.target.value)}>
        {months.toReversed().map((month) => (
          <option key={month} value={month}>
            {monthName(month)}
          </option>
        ))}
      </select>
      <button
        type="button"
        aria-label="次の月"
        disabled={!next}
        onClick={() => next && onChange(next)}
      >
        →
      </button>
    </div>
  );
}

export function TransactionTable({ rows }: { rows: Transactions }) {
  if (rows.length === 0) return <p className="muted">明細はありません。</p>;
  return (
    <table className="transactions">
      <thead>
        <tr>
          <th>日付</th>
          <th>摘要</th>
          <th className="number">金額</th>
          <th>カテゴリ</th>
          <th>口座</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id}>
            <td className="wide muted date">{longDate(row.date)}</td>
            <td className="description">
              {row.description || "（摘要なし）"}
              {row.labels.length > 0 && (
                <div>
                  {row.labels.map((label) => (
                    <span
                      key={label.id}
                      className={label.status === "needs_review" ? "tag review" : "tag"}
                    >
                      {label.name}
                      {label.status === "needs_review" && "（要確認）"}
                    </span>
                  ))}
                </div>
              )}
            </td>
            <td className="number">
              {row.type === "income" ? signedYen(row.amount) : yen(row.amount)}
            </td>
            <td className="wide muted">
              {row.category} / {row.subcategory}
            </td>
            <td className="wide muted">{row.account}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
