import { PieChart } from "echarts/charts";
import { TitleComponent } from "echarts/components";
import { type ECharts, init, use } from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useRef, useState } from "react";
import type { ExpensesByCategory } from "../server/query/monthly-expenses.ts";
import { categoryColor } from "./category-color.ts";
import { yen } from "./format.ts";

use([PieChart, TitleComponent, CanvasRenderer]);

type Categories = ExpensesByCategory["categories"];

const sumAmounts = (categories: Categories) => categories.reduce((sum, row) => sum + row.amount, 0);

/** 中央に出す文字。カテゴリを選ぶ前は合計、選んだ後はそのカテゴリの金額と割合 */
function centerText(categories: Categories, selected: string | null) {
  const total = sumAmounts(categories);
  const row = categories.find(({ category }) => category === selected);
  if (!row) return { text: "合計", subtext: yen(total) };
  const percent = ((row.amount / total) * 100).toFixed(1);
  return { text: row.category, subtext: `${yen(row.amount)}\n${percent}%` };
}

export function ExpensesPieChart({ categories }: { categories: Categories }) {
  const element = useRef<HTMLDivElement>(null);
  const chart = useRef<ECharts>(null);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    const instance = init(element.current);
    chart.current = instance;
    // もう一度クリックすると、選択を外す
    instance.on("click", ({ name }) => setSelected((current) => (current === name ? null : name)));
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(element.current!);
    return () => {
      observer.disconnect();
      instance.dispose();
    };
  }, []);

  useEffect(() => {
    chart.current!.setOption({
      title: {
        ...centerText(categories, selected),
        left: "center",
        top: "middle",
        textStyle: { fontSize: 16 },
        subtextStyle: { fontSize: 16, color: "#191919", lineHeight: 22 },
      },
      series: {
        type: "pie",
        radius: ["45%", "70%"],
        itemStyle: { borderColor: "#ffffff", borderWidth: 2 },
        data: categories.map((row) => ({
          name: row.category,
          value: row.amount,
          itemStyle: {
            color: categoryColor(row.category),
            opacity: selected === null || selected === row.category ? 1 : 0.3,
          },
        })),
      },
    });
  }, [categories, selected]);

  return <div ref={element} style={{ height: 380, maxWidth: 640 }} />;
}
