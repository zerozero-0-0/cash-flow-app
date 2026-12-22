import { useCallback, useMemo, useState } from "react";
import type { Months } from "../api.ts";
import { createPalette, hasNegative, labelOf, toSlices } from "../categories.ts";
import { netOf, netText, sourceSummary, totalText } from "../months.ts";
import { axes, Chart, type Color, tooltip } from "../Chart.tsx";
import { compactYen, monthName, monthTick, yen } from "../format.ts";
import { MonthPicker } from "../parts.tsx";

const NET = "net:収支";
const HUB = "hub:使えるお金";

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
      return {
        grid: { left: 8, right: 8, top: 48, bottom: 8, containLabel: true },
        legend: {
          type: "scroll",
          top: 0,
          textStyle: { color: c("--text") },
          icon: "roundRect",
          formatter: labelOf,
        },
        tooltip: {
          ...tooltip(c),
          trigger: "axis",
          axisPointer: { type: "shadow" },
          formatter: ([first]: { dataIndex: number }[]) => {
            const m = months[first!.dataIndex]!;
            const note = [m.month === provisionalMonth && "未確定", sourceSummary(m)]
              .filter(Boolean)
              .join("、");
            return [
              monthName(m.month) + (note && `（${note}）`),
              `収入 ${totalText(m.income)}`,
              `支出 ${totalText(m.expense)}`,
              `収支 ${netText(m)}`,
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
          ...palette.slices.map(({ id, color }) => ({
            name: id,
            type: "bar",
            stack: "expense",
            barMaxWidth: 24,
            cursor: "pointer",
            itemStyle: { color: c(color), borderColor: c("--surface"), borderWidth: 1 },
            data: months.map((m) => ({
              value: toSlices(m.expense.categories, palette).find((s) => s.id === id)?.amount ?? 0,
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
            // 途中の月は給与の前だと大きな赤字に見えるため、一部しか受信していない月と同じく線を引かない
            data: months.map((m) =>
              m.month === provisionalMonth ||
              m.income.source === "partial" ||
              m.expense.source === "partial"
                ? null
                : netOf(m),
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
          {months.some((m) => hasNegative(m.expense.categories)) &&
            "マイナスのカテゴリは棒に含めていません。"}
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
            {data.months.toReversed().map((m) => (
              <tr key={m.month}>
                <td>{monthName(m.month)}</td>
                <td className="number">{totalText(m.income)}</td>
                <td className="number">{totalText(m.expense)}</td>
                <td className="number">{netText(m)}</td>
                <td className="muted">
                  {[m.month === data.provisionalMonth && "未確定", sourceSummary(m)]
                    .filter(Boolean)
                    .join("、")}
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
  const current = data.months.find((m) => m.month === month)!;
  const net = netOf(current);

  const option = useCallback(
    (c: Color) => {
      const { income, expense } = current;
      const node = (id: string, amount: number, color = "--text-muted") => ({ id, amount, color });
      const slices = toSlices(expense.categories, palette);
      const refund = slices.reduce((sum, s) => sum + s.amount, 0) - expense.total;
      const surplus = income.total - expense.total;
      const isDrawn = ({ amount }: { amount: number }) => amount > 0;
      // 入る側と出る側の合計が同じになるよう、マイナスは反対側に置く
      const inflows = [
        node("in:収入", income.total),
        node("in:マイナスの支出（返金など）", refund),
        node("in:貯蓄などから", -surplus, "--series-other"),
      ].filter(isDrawn);
      const outflows = [
        ...slices,
        node("out:マイナスの収入", -income.total),
        node("out:手元に残った分", surplus),
      ].filter(isDrawn);
      return {
        tooltip: {
          ...tooltip(c),
          formatter: ({ data: d, value }: { data: FlowItem; value: number }) =>
            `${d.name ? labelOf(d.name) : `${labelOf(d.source!)} → ${labelOf(d.target!)}`}\n${yen(value)}`,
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
              formatter: ({ name }: { name: string }) => labelOf(name),
            },
            lineStyle: { color: "gradient", opacity: 0.35 },
            data: [
              ...[...inflows, ...outflows].map(({ id, color }) => ({
                name: id,
                itemStyle: { color: c(color) },
              })),
              { name: HUB, itemStyle: { color: c("--text") } },
            ],
            links: [
              ...inflows.map((n) => ({ source: n.id, target: HUB, value: n.amount })),
              ...outflows.map((n) => ({ source: HUB, target: n.id, value: n.amount })),
            ],
          },
        ],
      };
    },
    [current, palette],
  );

  const note = [month === data.provisionalMonth && "未確定", sourceSummary(current)]
    .filter(Boolean)
    .join("、");
  const { income, expense } = current;
  const isEmpty = income.categories.length === 0 && expense.categories.length === 0;
  return (
    <>
      <p>
        収入 {totalText(income)}、支出 {totalText(expense)}、収支 {netText(current)}
        {note && `（${note}）`}
      </p>
      {net === null && (
        <p className="muted">収入と支出のデータが揃っていないため、流れを描けません。</p>
      )}
      {net !== null && isEmpty && <p className="muted">収入も支出もありません。</p>}
      {net !== null && !isEmpty && (
        <Chart
          label="収入がどのカテゴリに使われたかの流れ。カテゴリごとの金額は、支出の画面の一覧で見られます"
          height={420}
          option={option}
        />
      )}
    </>
  );
}

/** 節には name、流れには source と target がある */
type FlowItem = { name?: string; source?: string; target?: string };
