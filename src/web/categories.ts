import type { Months } from "./api.ts";

const MAX_COLORS = 8;
// マネーフォワード MEに「その他」というカテゴリがあるため、別の名前にする
export const OTHER = "ほかのカテゴリ";
export const OTHER_COLOR = "--series-other";

export type Palette = {
  /** 色を割り当てたカテゴリ。この順に並べると、隣り合う色を見分けやすい */
  names: string[];
  colorOf: (category: string) => string;
};

/** 月を切り替えても同じカテゴリが同じ色になるよう、全期間の合計で色を決める */
export function createPalette(months: Months["months"]): Palette {
  const totals = new Map<string, number>();
  for (const { expense } of months) {
    for (const { category, amount } of expense.categories) {
      totals.set(category, (totals.get(category) ?? 0) + amount);
    }
  }
  const names = [...totals]
    .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ja"))
    .slice(0, MAX_COLORS)
    .map(([name]) => name);
  return {
    names,
    colorOf: (category) => {
      const index = names.indexOf(category);
      return index === -1 ? OTHER_COLOR : `--series-${index + 1}`;
    },
  };
}

/** 色のないカテゴリをまとめる。0円以下の部分は図に描けないため除く */
export function toSlices(
  categories: { category: string; amount: number }[],
  { names, colorOf }: Palette,
) {
  const amounts = new Map(categories.map((c) => [c.category, c.amount]));
  const other = categories
    .filter((c) => !names.includes(c.category))
    .reduce((sum, c) => sum + c.amount, 0);
  return [
    ...names.map((name) => ({ name, amount: amounts.get(name) ?? 0, color: colorOf(name) })),
    { name: OTHER, amount: other, color: OTHER_COLOR },
  ].filter((slice) => slice.amount > 0);
}
