import { useCallback, useMemo, useState } from "react";
import { type Months, type Transactions, useExpenses } from "../api.ts";
import { createPalette, OTHER, toSlices } from "../categories.ts";
import { Chart, type Color, tooltip } from "../Chart.tsx";
import { percent, signedYen, yen } from "../format.ts";
import { Loading, MonthPicker, sourceNote, TransactionTable } from "../parts.tsx";

type Props = { data: Months; month: string; onMonthChange: (month: string) => void };

export function Expenses({ data, month, onMonthChange }: Props) {
  // 月を変えたら選択を解除する
  const [selected, setSelected] = useState<{ month: string; category: string } | null>(null);
  const category = selected?.month === month ? selected.category : null;
  const select = useCallback(
    (name: string) =>
      setSelected((current) =>
        current?.month === month && current.category === name ? null : { month, category: name },
      ),
    [month],
  );

  const palette = useMemo(() => createPalette(data.months), [data]);
  const index = data.months.findIndex((m) => m.month === month);
  const { expense } = data.months[index]!;
  const slices = useMemo(() => toSlices(expense.categories, palette), [expense, palette]);
  const { data: transactions, error } = useExpenses(month);

  const option = useCallback(
    (c: Color) => ({
      tooltip: {
        ...tooltip(c),
        formatter: ({ name, value }: { name: string; value: number }) =>
          `${name}\n${yen(value)}（${percent(value, expense.total)}）`,
      },
      series: [
        {
          type: "pie",
          radius: ["52%", "84%"],
          selectedMode: false,
          itemStyle: { borderColor: c("--surface"), borderWidth: 2 },
          label: { show: false },
          data: slices.map(({ name, amount, color }) => ({
            name,
            value: amount,
            itemStyle: {
              color: c(color),
              opacity: category && !isInSlice(category, name, palette.names) ? 0.3 : 1,
            },
          })),
        },
      ],
    }),
    [slices, expense, category, palette],
  );

  const note = sourceNote(expense.source);
  const hasNegative = expense.categories.some((c) => c.amount < 0);
  const names = palette.names;
  const visible = (transactions ?? []).filter((t) => !category || isSelected(t, category, names));
  return (
    <>
      <MonthPicker
        months={data.months.map((m) => m.month)}
        value={month}
        onChange={onMonthChange}
      />
      {note && <p className="notice">{note}</p>}
      {hasNegative && <p className="notice">マイナスのカテゴリは、円グラフに含めていません。</p>}
      <section className="panel columns">
        <div>
          <h2>支出の合計</h2>
          <p className="total">{yen(expense.total)}</p>
          <Comparison data={data} index={index} />
          {slices.length > 0 && (
            <Chart
              label="カテゴリ別の支出の割合。同じ内容を隣の一覧でも選べます"
              height={280}
              option={option}
              onClick={({ name }) => select(name)}
            />
          )}
        </div>
        <ul className="rows" aria-label="カテゴリ別の支出">
          {expense.categories.map(({ category: name, amount }) => (
            <li key={name}>
              <button type="button" aria-pressed={category === name} onClick={() => select(name)}>
                <span className="swatch" style={{ background: `var(${palette.colorOf(name)})` }} />
                <span>{name}</span>
                <span className="number">{yen(amount)}</span>
                <span className="number muted">{percent(amount, expense.total)}</span>
              </button>
              {category === name && transactions && <Subcategories rows={visible} total={amount} />}
            </li>
          ))}
        </ul>
      </section>
      <section className="panel">
        <h2>{category ? `${category}の明細` : "明細"}</h2>
        {expense.source === "summary" && visible.length > 0 && (
          <p className="muted">受信済みの一部だけです。上の合計とは一致しません。</p>
        )}
        {transactions ? <TransactionTable rows={visible} /> : <Loading error={error} />}
      </section>
    </>
  );
}

const isInSlice = (category: string, slice: string, names: string[]) =>
  category === slice || (slice === OTHER && !names.includes(category));

/** 円グラフの「その他」を選んだときは、まとめたカテゴリをすべて含める */
const isSelected = (t: Transactions[number], category: string, names: string[]) =>
  t.category === category || (category === OTHER && !names.includes(t.category));

function Comparison({ data, index }: { data: Months; index: number }) {
  const current = data.months[index]!;
  const previous = data.months[index - 1];
  if (current.month === data.provisionalMonth) {
    return <p className="muted">月の途中のため未確定です</p>;
  }
  const isComparable =
    previous &&
    current.expense.source !== "partial" &&
    current.expense.source !== "missing" &&
    previous.expense.source !== "partial" &&
    previous.expense.source !== "missing";
  if (!isComparable) return null;
  return (
    <p className="muted">前月比 {signedYen(current.expense.total - previous.expense.total)}</p>
  );
}

function Subcategories({ rows, total }: { rows: Transactions; total: number }) {
  const groups = [...Map.groupBy(rows, (t) => t.subcategory)]
    .map(([name, items]) => ({ name, amount: items.reduce((sum, t) => sum + t.amount, 0) }))
    .toSorted((a, b) => b.amount - a.amount);
  return (
    <table>
      <tbody>
        {groups.map(({ name, amount }) => (
          <tr key={name}>
            <td className="indent">{name}</td>
            <td className="number">{yen(amount)}</td>
            <td className="number muted">{percent(amount, total)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
