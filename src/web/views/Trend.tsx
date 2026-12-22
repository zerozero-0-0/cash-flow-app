import { useCallback, useMemo, useState } from "react";
import type { Months } from "../api.ts";
import { createPalette, OTHER, OTHER_COLOR, toSlices } from "../categories.ts";
import { axes, Chart, type Color, tooltip } from "../Chart.tsx";
import { compactYen, monthName, monthTick, signedYen, yen } from "../format.ts";
import { MonthPicker, sourceNote } from "../parts.tsx";

const NET = "収支";

type Props = { data: Months; onOpenMonth: (month: string) => void };

export function Trend({ data, onOpenMonth }: Props) {
  const { months, provisionalMonth } = data;
  const palette = useMemo(() => createPalette(months), [months]);
  const [flowMonth, setFlowMonth] = useState(
    () => months.findLast((m) => m.month !== provisionalMonth)?.month ?? months.at(-1)!.month,
  );

  const option = useCallback(
    (c: Color) => {
      const { xAxis, yAxis } = axes(c);
      const series = [...palette.names, OTHER].map((name) => ({
        name,
        color: palette.colorOf(name),
      }));
      return {
        grid: { left: 8, right: 8, top: 48, bottom: 8, containLabel: true },
        legend: { type: "scroll", top: 0, textStyle: { color: c("--text") }, icon: "roundRect" },
        tooltip: {
          ...tooltip(c),
          trigger: "axis",
          axisPointer: { type: "shadow" },
          formatter: ([first]: { dataIndex: number }[]) => {
            const m = months[first!.dataIndex]!;
            return [
              monthName(m.month) + (m.month === provisionalMonth ? "（未確定）" : ""),
              `収入 ${yen(m.income.total)}`,
              `支出 ${yen(m.expense.total)}`,
              `収支 ${signedYen(m.income.total - m.expense.total)}`,
            ].join("\n");
          },
        },
        xAxis: {
          ...xAxis,
          type: "category",
          data: months.map((m) => monthTick(m.month)),
        },
        yAxis: {
          ...yAxis,
          type: "value",
          axisLabel: { ...yAxis.axisLabel, formatter: compactYen },
        },
        series: [
          ...series.map(({ name, color }) => ({
            name,
            type: "bar",
            stack: "expense",
            barMaxWidth: 24,
            cursor: "pointer",
            itemStyle: { color: c(color), borderColor: c("--surface"), borderWidth: 1 },
            data: months.map((m) => ({
              value:
                toSlices(m.expense.categories, palette).find((s) => s.name === name)?.amount ?? 0,
              itemStyle: { opacity: m.month === provisionalMonth ? 0.5 : 1 },
            })),
          })),
          {
            name: NET,
            type: "line",
            symbol: "circle",
            symbolSize: 8,
            lineStyle: { width: 2, color: c("--text") },
            itemStyle: { color: c("--text"), borderColor: c("--surface"), borderWidth: 2 },
            data: months.map((m) =>
              // 途中の月は給与の前だと大きな赤字に見えるため、線を引かない
              m.month === provisionalMonth ||
              m.expense.source === "missing" ||
              m.income.source === "missing"
                ? null
                : m.income.total - m.expense.total,
            ),
          },
        ],
      };
    },
    [months, provisionalMonth, palette],
  );

  return (
    <>
      <section className="panel">
        <h2>月ごとの支出と収支</h2>
        <p className="muted">
          棒を押すと、その月の支出を開きます。薄い棒は途中の月で、収支の線は引きません。
        </p>
        <Chart
          label="月ごとの支出の積み上げ棒グラフと、収入から支出を引いた収支の線。同じ数値を下の表で見られます"
          height={400}
          option={option}
          onClick={({ dataIndex }) => onOpenMonth(months[dataIndex]!.month)}
        />
        <MonthTable data={data} />
      </section>
      <section className="panel">
        <h2>お金の流れ</h2>
        <MonthPicker
          months={months.map((m) => m.month)}
          value={flowMonth}
          onChange={setFlowMonth}
        />
        <Flow data={data} month={flowMonth} />
      </section>
    </>
  );
}

function MonthTable({ data }: { data: Months }) {
  return (
    <details>
      <summary>表で見る</summary>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>月</th>
              <th className="number">収入</th>
              <th className="number">支出</th>
              <th className="number">収支</th>
              <th>備考</th>
            </tr>
          </thead>
          <tbody>
            {data.months.toReversed().map(({ month, income, expense }) => (
              <tr key={month}>
                <td>{monthName(month)}</td>
                <td className="number">{yen(income.total)}</td>
                <td className="number">{yen(expense.total)}</td>
                <td className="number">{signedYen(income.total - expense.total)}</td>
                <td className="muted">
                  {month === data.provisionalMonth
                    ? "未確定"
                    : {
                        detail: "",
                        summary: "月次集計",
                        partial: "一部のみ",
                        missing: "データなし",
                      }[expense.source]}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Flow({ data, month }: { data: Months; month: string }) {
  const palette = useMemo(() => createPalette(data.months), [data]);
  const { income, expense } = data.months.find((m) => m.month === month)!;
  const net = income.total - expense.total;
  const slices = useMemo(() => toSlices(expense.categories, palette), [expense, palette]);

  const option = useCallback(
    (c: Color) => {
      const hub = "使えるお金";
      const node = (name: string, color: string) => ({ name, itemStyle: { color: c(color) } });
      // 収入と支出に同じ名前のカテゴリがあっても、別の節にする
      const outflows = [
        ...slices.map(({ name, amount, color }) => ({ name: `${name} `, amount, color })),
        ...(net > 0 ? [{ name: "手元に残った分", amount: net, color: "--text-muted" }] : []),
      ];
      const inflows = [
        ...(income.total > 0
          ? [{ name: "収入", amount: income.total, color: "--text-muted" }]
          : []),
        ...(net < 0 ? [{ name: "貯蓄などから", amount: -net, color: OTHER_COLOR }] : []),
      ];
      return {
        tooltip: {
          ...tooltip(c),
          formatter: (p: { name: string; value: number }) =>
            `${p.name.replace(" > ", " → ")}\n${yen(p.value)}`,
        },
        series: [
          {
            type: "sankey",
            left: 8,
            right: 130,
            top: 8,
            bottom: 8,
            nodeWidth: 12,
            nodeGap: 12,
            draggable: false,
            // 0にすると、渡した順（色を見分けやすい順）のまま並ぶ
            layoutIterations: 0,
            label: {
              color: c("--text"),
              formatter: (p: { name: string }) => p.name.trim(),
            },
            lineStyle: { color: "gradient", opacity: 0.35 },
            data: [
              ...inflows.map((n) => node(n.name, n.color)),
              node(hub, "--text"),
              ...outflows.map((n) => node(n.name, n.color)),
            ],
            links: [
              ...inflows.map((n) => ({ source: n.name, target: hub, value: n.amount })),
              ...outflows.map((n) => ({ source: hub, target: n.name, value: n.amount })),
            ],
          },
        ],
      };
    },
    [slices, income, net],
  );

  if (slices.length === 0 && income.total <= 0) {
    return <p className="muted">この月のデータはありません。</p>;
  }
  const notes = new Set([sourceNote(income.source), sourceNote(expense.source)]);
  return (
    <>
      <p>
        収入 {yen(income.total)}、支出 {yen(expense.total)}、収支 {signedYen(net)}
        {month === data.provisionalMonth && "（未確定）"}
      </p>
      {[...notes].map(
        (note) =>
          note && (
            <p key={note} className="muted">
              {note}
            </p>
          ),
      )}
      <Chart label="収入がどのカテゴリに使われたかの流れ" height={420} option={option} />
    </>
  );
}
