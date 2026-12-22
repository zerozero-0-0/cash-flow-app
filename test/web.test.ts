import { describe, expect, it } from "vitest";
import type { Months } from "../src/web/api.ts";
import {
  createPalette,
  idOf,
  OTHER,
  positiveTotal,
  toFlow,
  toSlices,
} from "../src/web/categories.ts";
import { percent } from "../src/web/format.ts";
import { netOf, sourceSummary, totalText } from "../src/web/months.ts";

type Month = Months["months"][number];
type Source = Month["expense"]["source"];

const side = (amounts: Record<string, number>, source: Source = "detail") => ({
  total: Object.values(amounts).reduce((sum, amount) => sum + amount, 0),
  source,
  categories: Object.entries(amounts).map(([category, amount]) => ({ category, amount })),
});
const month = (expense: Month["expense"], income = side({ 収入: 100 })): Month => ({
  month: "2026-11",
  expense,
  income,
});

describe("カテゴリの色とまとめ", () => {
  const eight = { 一: 90, 二: 80, 三: 70, 四: 60, 五: 50, 六: 40, 七: 30, ほかのカテゴリ: 20 };

  it("9位以下をまとめ、同じ名前の実在カテゴリとは分ける", () => {
    const { categories } = side({ ...eight, 九: 3, 十: 2 });
    const palette = createPalette([month(side({ ...eight, 九: 3, 十: 2 }))]);
    const slices = toSlices(categories, palette);
    expect(slices).toHaveLength(9);
    expect(slices.find((s) => s.id === idOf("ほかのカテゴリ"))?.amount).toBe(20);
    expect(slices.find((s) => s.id === OTHER)?.amount).toBe(5);
  });

  it("その月になくても、色は全期間の合計で決まる", () => {
    const palette = createPalette([month(side({ 食費: 10 })), month(side({ 住宅: 99 }))]);
    expect(palette.colorOf("食費")).toBe("--series-2");
  });

  it("マイナスのカテゴリは描かず、まとめの中でも相殺しない", () => {
    const { categories } = side({ ...eight, 九: 10, 十: -9 });
    const palette = createPalette([month(side({ ...eight, 九: 10, 十: -9 }))]);
    expect(toSlices(categories, palette).find((s) => s.id === OTHER)?.amount).toBe(10);
  });

  it("割合は100%を超えず、マイナスには出さない", () => {
    const { categories } = side({ 食費: 10000, 交通費: -9000 });
    expect(percent(10000, positiveTotal(categories))).toBe("100.0%");
    expect(percent(-9000, positiveTotal(categories))).toBe("–");
  });
});

describe("お金の流れ", () => {
  it.each([
    ["黒字", { 食費: 60 }, { 収入: 100 }],
    ["赤字", { 食費: 160 }, { 収入: 100 }],
    ["返金がある", { 食費: 60, 交通費: -50 }, { 収入: 100 }],
    ["収入がマイナス", { 食費: 60, 交通費: -50 }, { 収入: -30 }],
    ["支出の合計がマイナス", { 交通費: -50 }, { 収入: 0 }],
  ])("%sとき、入る側と出る側の合計が同じになる", (_name, expense, income) => {
    const m = month(side(expense), side(income));
    const { inflows, outflows } = toFlow(m, createPalette([m]));
    expect(positiveTotal(inflows)).toBeGreaterThan(0);
    expect(positiveTotal(inflows)).toBe(positiveTotal(outflows));
  });

  it("0円だけの月は、何も描かない", () => {
    const m = month(side({ 食費: 0 }), side({ 収入: 0 }));
    expect(toFlow(m, createPalette([m]))).toEqual({ inflows: [], outflows: [] });
  });
});

describe("データのない月", () => {
  it("0円や赤字に見せない", () => {
    const m = month(side({ 食費: 50000 }, "summary"), side({}, "missing"));
    expect(totalText(m.income)).toBe("–");
    expect(netOf(m)).toBeNull();
    expect(sourceSummary(m)).toBe("収入はデータなし、支出は月次集計");
  });

  it("片方だけ一部受信の月は、収支を出さない", () => {
    expect(netOf(month(side({ 食費: 1 }, "summary"), side({}, "partial")))).toBeNull();
    expect(netOf(month(side({ 食費: 1 }, "partial"), side({}, "partial")))).toBe(-1);
  });

  it("受信済みの0円は0円と見せる", () => {
    const m = month(side({}), side({}));
    expect(totalText(m.income)).toBe("0円");
    expect(netOf(m)).toBe(0);
  });
});
