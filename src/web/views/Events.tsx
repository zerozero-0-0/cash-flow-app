import { useCallback, useMemo } from "react";
import { type Labels, type Transactions, useLabels, useLabelTransactions } from "../api.ts";
import { axes, Chart, type Color, tooltip } from "../Chart.tsx";
import { positiveTotal } from "../categories.ts";
import { compactYen, longDate, percent, yen } from "../format.ts";
import { Empty, Loading, TransactionTable } from "../parts.tsx";

type Label = Labels[number];
type Props = { selectedId: number | null; onSelect: (id: number) => void };

export function Events({ selectedId, onSelect }: Props) {
  const { data: labels, error } = useLabels();
  const selected =
    labels?.find((l) => l.id === selectedId) ??
    labels?.find((l) => l.parentId === null && l.count > 0) ??
    labels?.[0];
  if (!labels) return <Loading error={error} />;
  if (!selected)
    return <Empty>ラベルはまだありません。Museで明細にラベルを付けると、ここに出ます。</Empty>;

  return (
    <>
      <div className="month-picker">
        <select
          aria-label="ラベル"
          value={selected.id}
          onChange={(event) => onSelect(Number(event.target.value))}
        >
          {toTree(labels).map(({ label, depth }) => (
            <option key={label.id} value={label.id}>
              {"　".repeat(depth)}
              {label.name}
              {!label.isDefined && "（未登録）"}
            </option>
          ))}
        </select>
      </div>
      <Detail
        key={selected.id}
        label={selected}
        childLabels={labels.filter((l) => l.parentId === selected.id)}
        onSelect={onSelect}
      />
    </>
  );
}

function toTree(labels: Labels) {
  const children = Map.groupBy(labels, (l) => l.parentId);
  const walk = (parentId: number | null, depth: number): { label: Label; depth: number }[] =>
    (children.get(parentId) ?? []).flatMap((label) => [
      { label, depth },
      ...walk(label.id, depth + 1),
    ]);
  return walk(null, 0);
}

type DetailProps = { label: Label; childLabels: Labels; onSelect: (id: number) => void };

function Detail({ label, childLabels, onSelect }: DetailProps) {
  const { data: transactions, error } = useLabelTransactions(label.id);
  return (
    <>
      <section className="panel">
        <h2>{label.name}の支出</h2>
        <p className="total">{yen(label.expense)}</p>
        <p className="muted">
          {label.from && label.to
            ? `${longDate(label.from)}〜${longDate(label.to)}、${label.count}件`
            : "明細はありません"}
          {label.income > 0 && `、収入 ${yen(label.income)}`}
        </p>
      </section>
      {childLabels.length > 0 && <Children labels={childLabels} onSelect={onSelect} />}
      {transactions ? (
        <>
          <Categories rows={transactions} />
          <section className="panel">
            <h2>明細</h2>
            <TransactionTable rows={transactions} />
          </section>
        </>
      ) : (
        <Loading error={error} />
      )}
    </>
  );
}

/** 1明細に複数のラベルが付くため、割合ではなく金額を比べる */
function Children({ labels, onSelect }: { labels: Labels; onSelect: (id: number) => void }) {
  const sorted = useMemo(() => labels.toSorted((a, b) => a.expense - b.expense), [labels]);
  const option = useCallback(
    (c: Color) => {
      const { xAxis, yAxis } = axes(c);
      return {
        grid: { left: 8, right: 72, top: 8, bottom: 8, containLabel: true },
        tooltip: {
          ...tooltip(c),
          formatter: ({ dataIndex }: { dataIndex: number }) => {
            const l = sorted[dataIndex]!;
            return `${l.name}\n${yen(l.expense)}（${l.count}件）`;
          },
        },
        xAxis: {
          type: "value",
          splitLine: yAxis.splitLine,
          axisLabel: { ...yAxis.axisLabel, formatter: compactYen, hideOverlap: true },
        },
        yAxis: {
          ...xAxis,
          type: "category",
          axisLabel: { color: c("--text") },
          data: sorted.map((l) => l.name),
        },
        series: [
          {
            type: "bar",
            barMaxWidth: 24,
            cursor: "pointer",
            itemStyle: { color: c("--series-1"), borderRadius: [0, 4, 4, 0] },
            label: {
              show: true,
              position: "right",
              color: c("--text"),
              formatter: ({ value }: { value: number }) => compactYen(value),
            },
            data: sorted.map((l) => l.expense),
          },
        ],
      };
    },
    [sorted],
  );
  return (
    <section className="panel">
      <h2>内訳の比較</h2>
      <p className="muted">棒を押すと、そのラベルを開きます。</p>
      <Chart
        label="子ラベルごとの支出の棒グラフ。上のラベルの選択からも開けます"
        height={56 + sorted.length * 40}
        option={option}
        onClick={({ dataIndex }) => onSelect(sorted[dataIndex]!.id)}
      />
    </section>
  );
}

function Categories({ rows }: { rows: Transactions }) {
  const groups = [
    ...Map.groupBy(
      rows.filter((t) => t.type === "expense"),
      (t) => t.category,
    ),
  ]
    .map(([name, items]) => ({ name, amount: items.reduce((sum, t) => sum + t.amount, 0) }))
    .toSorted((a, b) => b.amount - a.amount);
  if (groups.length === 0) return null;
  return (
    <section className="panel">
      <h2>カテゴリの内訳</h2>
      <table>
        <tbody>
          {groups.map(({ name, amount }) => (
            <tr key={name}>
              <td>{name}</td>
              <td className="number">{yen(amount)}</td>
              <td className="number muted">{percent(amount, positiveTotal(groups))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
