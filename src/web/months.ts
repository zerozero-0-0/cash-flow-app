import type { Months } from "./api.ts";
import { signedYen, yen } from "./format.ts";

type Month = Months["months"][number];
type Side = Pick<Month["expense"], "source" | "total">;

/** データがない側を0円と見せない */
export const totalText = ({ source, total }: Side) => (source === "missing" ? "–" : yen(total));

/** 収支。片方だけデータがない、または一部だけの月は、偽の赤字や黒字になるため出さない */
export function netOf({ income, expense }: Pick<Month, "income" | "expense">) {
  const isMissing = income.source === "missing" || expense.source === "missing";
  const isUneven = (income.source === "partial") !== (expense.source === "partial");
  return isMissing || isUneven ? null : income.total - expense.total;
}

export const netText = (month: Month) => {
  const net = netOf(month);
  return net === null ? "–" : signedYen(net);
};

const SOURCE_LABELS = {
  detail: "",
  summary: "月次集計",
  partial: "一部のみ",
  missing: "データなし",
} as const;
export const sourceLabel = (source: Side["source"]) => SOURCE_LABELS[source];

/** 収入と支出の出どころが違えば、どちらの話かを添える */
export function sourceSummary({ income, expense }: Pick<Month, "income" | "expense">) {
  if (income.source === expense.source) return sourceLabel(income.source);
  return [
    income.source !== "detail" && `収入は${sourceLabel(income.source)}`,
    expense.source !== "detail" && `支出は${sourceLabel(expense.source)}`,
  ]
    .filter(Boolean)
    .join("、");
}
