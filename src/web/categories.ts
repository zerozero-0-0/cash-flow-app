import type { Months } from "./api.ts";

const MAX_COLORS = 8;
const OTHER_COLOR = "--series-other";

type Category = { category: string; amount: number };

/**
 * グラフの要素の識別子。「種類:表示名」の形にし、実在のカテゴリが
 * 「ほかのカテゴリ」や「収支」という名前でも、画面側で作った要素と混ざらないようにする
 */
export const idOf = (category: string) => `category:${category}`;
export const OTHER = "other:ほかのカテゴリ";
export const labelOf = (id: string) => id.slice(id.indexOf(":") + 1);

export type Slice = { id: string; amount: number; color: string };

export type Palette = {
  colorOf: (category: string) => string;
  /** カテゴリが入る要素のid。色を割り当てていなければOTHER */
  sliceOf: (category: string) => string;
  /** 色を見分けやすい順に並べた要素 */
  slices: { id: string; color: string }[];
};

/** 月を切り替えても同じカテゴリが同じ色になるよう、全期間の合計で色を決める */
export function createPalette(months: Months["months"]): Palette {
  const totals = new Map<string, number>();
  for (const { expense } of months) {
    for (const { category, amount } of expense.categories) {
      totals.set(category, (totals.get(category) ?? 0) + amount);
    }
  }
  const colors = new Map(
    [...totals]
      .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ja"))
      .slice(0, MAX_COLORS)
      .map(([category], index) => [category, `--series-${index + 1}`]),
  );
  return {
    colorOf: (category) => colors.get(category) ?? OTHER_COLOR,
    sliceOf: (category) => (colors.has(category) ? idOf(category) : OTHER),
    slices: [
      ...[...colors].map(([category, color]) => ({ id: idOf(category), color })),
      { id: OTHER, color: OTHER_COLOR },
    ],
  };
}

/** 図に描く要素。マイナスのカテゴリは描けないため除く */
export function toSlices(categories: Category[], palette: Palette): Slice[] {
  const amounts = new Map<string, number>();
  for (const { category, amount } of categories) {
    if (amount <= 0) continue;
    const id = palette.sliceOf(category);
    amounts.set(id, (amounts.get(id) ?? 0) + amount);
  }
  return palette.slices.flatMap(({ id, color }) => {
    const amount = amounts.get(id);
    return amount ? [{ id, color, amount }] : [];
  });
}

export const hasNegative = (categories: Category[]) => categories.some((c) => c.amount < 0);

/** 割合の分母。マイナスを含む合計で割ると、100%を超えてしまう */
export const positiveTotal = (categories: { amount: number }[]) =>
  categories.reduce((sum, c) => sum + Math.max(0, c.amount), 0);
