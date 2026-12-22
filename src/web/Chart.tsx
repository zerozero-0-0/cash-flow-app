import { BarChart, LineChart, PieChart, SankeyChart } from "echarts/charts";
import { GridComponent, LegendComponent, TooltipComponent } from "echarts/components";
import { type EChartsCoreOption, init, use } from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useRef, useSyncExternalStore } from "react";

use([
  BarChart,
  LineChart,
  PieChart,
  SankeyChart,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  CanvasRenderer,
]);

const darkQuery = matchMedia("(prefers-color-scheme: dark)");
const subscribe = (onChange: () => void) => {
  darkQuery.addEventListener("change", onChange);
  return () => darkQuery.removeEventListener("change", onChange);
};

/** CSSの変数の値を読む。canvasにはvar()を渡せない */
export type Color = (name: string) => string;
const color: Color = (name) => getComputedStyle(document.documentElement).getPropertyValue(name);

export type ChartClick = { name: string; seriesName?: string; dataIndex: number };

type Props = {
  label: string;
  height: number;
  option: (color: Color) => EChartsCoreOption;
  onClick?: (event: ChartClick) => void;
};

export function Chart({ label, height, option, onClick }: Props) {
  const element = useRef<HTMLDivElement>(null);
  const chart = useRef<ReturnType<typeof init>>(null);
  const click = useRef(onClick);
  const isDark = useSyncExternalStore(subscribe, () => darkQuery.matches);

  useEffect(() => {
    click.current = onClick;
  }, [onClick]);

  useEffect(() => {
    const instance = init(element.current);
    chart.current = instance;
    instance.on("click", (event) => {
      const { name, seriesName, dataIndex } = event as ChartClick;
      click.current?.({ name, seriesName, dataIndex });
    });
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(element.current!);
    return () => {
      observer.disconnect();
      instance.dispose();
    };
  }, []);

  useEffect(() => {
    chart.current?.setOption(
      {
        animationDuration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 300,
        textStyle: {
          fontFamily: getComputedStyle(document.body).fontFamily,
          color: color("--text"),
        },
        ...option(color),
      },
      { notMerge: true },
    );
    // CSSの変数の値が変わるため、配色の切り替えでも描き直す
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [option, isDark]);

  return <div ref={element} className="chart" role="img" aria-label={label} style={{ height }} />;
}

/** 摘要やカテゴリ名をHTMLとして解釈させないため、canvasに描く */
export const tooltip = (c: Color) => ({
  renderMode: "richText" as const,
  confine: true,
  backgroundColor: c("--surface"),
  borderColor: c("--line"),
  textStyle: { color: c("--text"), fontSize: 13 },
});

export const axes = (c: Color) => ({
  xAxis: {
    axisLine: { lineStyle: { color: c("--line") } },
    axisTick: { show: false },
    axisLabel: { color: c("--text-muted") },
  },
  yAxis: {
    splitLine: { lineStyle: { color: c("--line") } },
    axisLabel: { color: c("--text-muted") },
  },
});
