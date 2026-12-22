import { useCallback } from "react";
import { type Income as IncomeData, useIncome } from "../api.ts";
import { axes, Chart, type Color, tooltip } from "../Chart.tsx";
import { compactYen, monthName, monthTick, yen } from "../format.ts";
import { sourceLabel, totalText } from "../months.ts";
import { Empty, Loading, TransactionTable } from "../parts.tsx";

export function Income() {
  const { data, error } = useIncome();
  if (!data) return <Loading error={error} />;
  if (data.months.length === 0) return <Empty>まだデータを受信していません。</Empty>;
  return <IncomeView data={data} />;
}

function IncomeView({ data }: { data: IncomeData }) {
  const { months, transactions, provisionalMonth } = data;
  const option = useCallback(
    (c: Color) => {
      const { xAxis, yAxis } = axes(c);
      const bar = (
        name: string,
        color: string,
        value: (m: IncomeData["months"][number]) => number | null,
      ) => ({
        name,
        type: "bar",
        stack: "income",
        barMaxWidth: 24,
        itemStyle: { color: c(color), borderColor: c("--surface"), borderWidth: 1 },
        data: months.map((m) => ({
          value: value(m),
          itemStyle: { opacity: m.month === provisionalMonth ? 0.5 : 1 },
        })),
      });
      return {
        grid: { left: 8, right: 8, top: 48, bottom: 8, containLabel: true },
        legend: { top: 0, left: 0, textStyle: { color: c("--text") }, icon: "roundRect" },
        tooltip: {
          ...tooltip(c),
          trigger: "axis",
          axisPointer: { type: "shadow" },
          formatter: ([first]: { dataIndex: number }[]) => {
            const m = months[first!.dataIndex]!;
            const kinds =
              m.salary === null || m.other === null
                ? ["内訳はわかりません"]
                : [`給与 ${yen(m.salary)}`, `それ以外 ${yen(m.other)}`];
            if (m.source === "missing") return `${monthName(m.month)}\nデータなし`;
            const note = [m.month === provisionalMonth && "未確定", sourceLabel(m.source)]
              .filter(Boolean)
              .join("、");
            return [
              monthName(m.month) + (note && `（${note}）`),
              `合計 ${yen(m.total)}`,
              ...kinds,
            ].join("\n");
          },
        },
        xAxis: { ...xAxis, type: "category", data: months.map((m) => monthTick(m.month)) },
        yAxis: {
          ...yAxis,
          type: "value",
          axisLabel: { ...yAxis.axisLabel, formatter: compactYen },
        },
        series: [
          bar("給与", "--series-1", (m) => m.salary),
          bar("それ以外", "--series-2", (m) => m.other),
          bar("内訳不明", "--series-other", (m) => (m.salary === null ? m.total : null)),
        ],
      };
    },
    [months, provisionalMonth],
  );

  return (
    <>
      <section className="panel">
        <h2>月ごとの収入</h2>
        <p className="muted">
          「それ以外」は、ポイント還元や返金などです。明細のない古い月は、内訳がわかりません。
        </p>
        <Chart
          label="月ごとの収入の棒グラフ。同じ数値を下の表で見られます"
          height={320}
          option={option}
        />
        <details>
          <summary>表で見る</summary>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>月</th>
                  <th className="number">合計</th>
                  <th className="number">給与</th>
                  <th className="number">それ以外</th>
                </tr>
              </thead>
              <tbody>
                {months.toReversed().map((m) => (
                  <tr key={m.month}>
                    <td>
                      {monthName(m.month)}
                      {m.month === provisionalMonth && "（未確定）"}
                      {m.source !== "detail" && `（${sourceLabel(m.source)}）`}
                    </td>
                    <td className="number">{totalText(m)}</td>
                    <td className="number">{m.salary === null ? "–" : yen(m.salary)}</td>
                    <td className="number">{m.other === null ? "–" : yen(m.other)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </section>
      <section className="panel">
        <h2>収入の明細</h2>
        <TransactionTable rows={transactions} />
      </section>
    </>
  );
}
