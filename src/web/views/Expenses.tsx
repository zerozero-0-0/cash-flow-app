import { useCallback, useMemo, useState } from "react";
import { type Months, type Transactions, useExpenses } from "../api.ts";
import {
  createPalette,
  hasNegative,
  idOf,
  labelOf,
  OTHER,
  type Palette,
  positiveTotal,
  toSlices,
} from "../categories.ts";
import { Chart, type Color, tooltip } from "../Chart.tsx";
import { percent, signedYen, yen } from "../format.ts";
import { totalText } from "../months.ts";
import { Loading, MonthPicker, sourceNote, TransactionTable } from "../parts.tsx";

type Props = { data: Months; month: string; onMonthChange: (month: string) => void };

export function Expenses({ data, month, onMonthChange }: Props) {
  // 月を変えたら選択を解除する
  const [selected, setSelected] = useState<{ month: string; id: string } | null>(null);
  const selectedId = selected?.month === month ? selected.id : null;
  const select = useCallback(
    (id: string) =>
      setSelected((current) =>
        current?.month === month && current.id === id ? null : { month, id },
      ),
    [month],
  );

  const palette = useMemo(() => createPalette(data.months), [data]);
  const index = data.months.findIndex((m) => m.month === month);
  const { expense } = data.months[index]!;
  const slices = useMemo(() => toSlices(expense.categories, palette), [expense, palette]);
  const whole = positiveTotal(expense.categories);
  const { data: transactions, error } = useExpenses(month);

  const selectedSlice =
    selectedId && selectedId !== OTHER ? palette.sliceOf(labelOf(selectedId)) : selectedId;

  const option = useCallback(
    (c: Color) => ({
      tooltip: {
        ...tooltip(c),
        formatter: ({ name, value }: { name: string; value: number }) =>
          `${labelOf(name)}\n${yen(value)}（${percent(value, whole)}）`,
      },
      series: [
        {
          type: "pie",
          radius: ["52%", "84%"],
          selectedMode: false,
          itemStyle: { borderColor: c("--surface"), borderWidth: 2 },
          label: { show: false },
          data: slices.map(({ id, amount, color }) => ({
            name: id,
            value: amount,
            itemStyle: {
              color: c(color),
              opacity: selectedSlice && selectedSlice !== id ? 0.3 : 1,
            },
          })),
        },
      ],
    }),
    [slices, whole, selectedSlice],
  );

  const note = sourceNote(expense.source);
  const visible = (transactions ?? []).filter((t) => isSelected(t, selectedId, palette));
  return (
    <>
      <MonthPicker
        months={data.months.map((m) => m.month)}
        value={month}
        onChange={onMonthChange}
      />
      {note && <p className="notice">{note}</p>}
      {hasNegative(expense.categories) && (
        <p className="notice">
          マイナスのカテゴリは円グラフに含めず、割合はそれを除いた合計で計算しています。
        </p>
      )}
      <section className="panel columns">
        <div>
          <h2>支出の合計</h2>
          <p className="total">{totalText(expense)}</p>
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
              <button
                type="button"
                aria-pressed={selectedId === idOf(name)}
                onClick={() => select(idOf(name))}
              >
                <span className="swatch" style={{ background: `var(${palette.colorOf(name)})` }} />
                <span>{name}</span>
                <span className="number">{yen(amount)}</span>
                <span className="number muted">{percent(amount, whole)}</span>
              </button>
              {selectedId === idOf(name) && transactions && (
                <Subcategories rows={visible} total={amount} />
              )}
            </li>
          ))}
        </ul>
      </section>
      <section className="panel">
        <h2>{selectedId ? `${labelOf(selectedId)}の明細` : "明細"}</h2>
        {expense.source === "summary" && visible.length > 0 && (
          <p className="muted">受信済みの一部だけです。上の合計とは一致しません。</p>
        )}
        {transactions ? <TransactionTable rows={visible} /> : <Loading error={error} />}
      </section>
    </>
  );
}

/** 円グラフの「ほかのカテゴリ」を選んだときは、まとめたカテゴリをすべて含める */
function isSelected(t: Transactions[number], selectedId: string | null, palette: Palette) {
  if (selectedId === null) return true;
  return selectedId === OTHER
    ? palette.sliceOf(t.category) === OTHER
    : idOf(t.category) === selectedId;
}

function Comparison({ data, index }: { data: Months; index: number }) {
  const current = data.months[index]!;
  const previous = data.months[index - 1];
  if (current.month === data.provisionalMonth) {
    return <p className="muted">月の途中のため未確定です</p>;
  }
  // MEの月次集計と明細では定義が違うことがあるため、出どころが同じ月どうしだけを比べる
  const { source } = current.expense;
  const isComparable =
    previous?.expense.source === source && (source === "detail" || source === "summary");
  if (!isComparable) return null;
  return (
    <p className="muted">前月比 {signedYen(current.expense.total - previous.expense.total)}</p>
  );
}

function Subcategories({ rows, total }: { rows: Transactions; total: number }) {
  const groups = [...Map.groupBy(rows, (t) => t.subcategory)]
    .map(([name, items]) => ({ name, amount: items.reduce((sum, t) => sum + t.amount, 0) }))
    .toSorted((a, b) => b.amount - a.amount);
  // 月次集計で代用した月は、明細が一部しかない
  const rest = groups.reduce((sum, g) => sum - g.amount, total);
  const whole = positiveTotal(groups) + Math.max(0, rest);
  return (
    <table>
      <tbody>
        {groups.map(({ name, amount }) => (
          <tr key={name}>
            <td className="indent">{name}</td>
            <td className="number">{yen(amount)}</td>
            <td className="number muted">{percent(amount, whole)}</td>
          </tr>
        ))}
        {rest !== 0 && (
          <tr>
            <td className="indent muted">明細との差</td>
            <td className="number">{yen(rest)}</td>
            <td className="number muted">{percent(rest, whole)}</td>
          </tr>
        )}
      </tbody>
    </table>
  );
}
