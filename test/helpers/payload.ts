import type { ExportPayload } from "../../src/shared/export-payload.ts";
import { transactionIds } from "../../src/shared/transaction-id.ts";

type Transaction = ExportPayload["transactions"][number];

/** idは、同じ内容の1件目として計算する */
export function transaction(values: Partial<Transaction> = {}): Transaction {
  const content = {
    date: "2026-12-10",
    institution_name: "みどり銀行",
    account_name: "普通",
    description: "架空食堂",
    amount: 1800,
    type: "expense" as const,
    category: "食費",
    subcategory: "外食",
    is_excluded: false,
    ...values,
  };
  return { id: transactionIds([content])[0]!, ...content };
}

export const payload = (values: Partial<ExportPayload> = {}): ExportPayload => ({
  schema_version: 1,
  export_id: "2026-12-20-weekly-1",
  exported_at: "2026-12-20T21:00:00+09:00",
  script_sha256: "0".repeat(64),
  range: { from: "2026-12-01", to: "2026-12-20" },
  transactions: [transaction()],
  events: [],
  annotations: [],
  mf_monthly_totals: [],
  analyses: [],
  ...values,
});
