import type { ExportPayload } from "../../src/shared/export-payload.ts";

export const transactionId = (n: number) =>
  `00000000-0000-5000-8000-${String(n).padStart(12, "0")}`;

export const transaction = (
  values: Partial<ExportPayload["transactions"][number]> = {},
): ExportPayload["transactions"][number] => ({
  id: transactionId(1),
  date: "2026-12-10",
  institution_name: "みどり銀行",
  account_name: "普通",
  description: "架空食堂",
  amount: 1800,
  type: "expense",
  category: "食費",
  subcategory: "外食",
  is_excluded: false,
  ...values,
});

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
  analysis: null,
  ...values,
});
