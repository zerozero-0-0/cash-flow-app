import { monthsBetween } from "../../src/shared/date.ts";
import type { Payload } from "../../src/shared/payload.ts";

type Transaction = Payload["transactions"][number];
type Label = Payload["labels"][number];

export function tx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    date: "2026-12-10",
    institution_name: "あおぞらカード",
    account_name: "あおぞらカード",
    description: "架空ストア",
    amount: 1000,
    type: "expense",
    category: "食費",
    subcategory: "食料品",
    ...overrides,
  };
}

export function label(
  transaction: Transaction,
  names: Record<string, Label["extra_labels"][number]["status"]>,
  overrides: Partial<Label> = {},
): Label {
  const { category: _category, subcategory: _subcategory, ...identity } = transaction;
  return {
    ...identity,
    seq: 1,
    excluded: false,
    extra_labels: Object.entries(names).map(([name, status]) => ({ name, status })),
    ...overrides,
  };
}

export function monthChecks(
  range: Payload["range"],
  transactions: Transaction[],
): Payload["month_checks"] {
  return monthsBetween(range.from, range.to).map((month) => {
    const rows = transactions.filter((t) => t.date.startsWith(month));
    const total = (type: Transaction["type"]) =>
      rows.filter((t) => t.type === type).reduce((sum, t) => sum + t.amount, 0);
    return {
      month,
      count: rows.length,
      expense_total: total("expense"),
      income_total: total("income"),
    };
  });
}

/** 検証に通る最小のペイロード。照合値は明細から計算する */
export function payload(overrides: Partial<Payload> = {}): Payload {
  const range = overrides.range ?? { from: "2026-12-01", to: "2026-12-20" };
  const transactions = overrides.transactions ?? [tx()];
  return {
    schema_version: 1,
    export_id: "export-1",
    exported_at: "2026-12-20T21:00:00+09:00",
    script_sha256: "a".repeat(64),
    range,
    month_checks: monthChecks(range, transactions),
    transactions,
    label_definitions: [],
    labels: [],
    monthly_summary: [],
    analysis: null,
    ...overrides,
  };
}
