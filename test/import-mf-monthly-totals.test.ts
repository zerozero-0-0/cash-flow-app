import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { importMfMonthlyTotals } from "../src/server/import/mf-monthly-totals.ts";
import type { ExportPayload } from "../src/shared/export-payload.ts";
import { openTestDb } from "./helpers/db.ts";
import { addRawExport } from "./helpers/rows.ts";

let testDb: Awaited<ReturnType<typeof openTestDb>>;
beforeAll(async () => {
  testDb = await openTestDb();
});
beforeEach(async () => {
  await testDb.reset();
});
afterAll(async () => {
  await testDb.close();
});

async function receive(mf_monthly_totals: ExportPayload["mf_monthly_totals"]) {
  const rawExportId = await addRawExport(testDb.db, "2026-12-01", "2026-12-20", {
    exportId: randomUUID(),
  });
  await importMfMonthlyTotals(testDb.db, rawExportId, { mf_monthly_totals });
}

const saved = async () =>
  (
    await testDb.db.execute(sql`
      select month, type, category, amount::int, raw_export_id::int
      from mf_monthly_totals order by month, type, category
    `)
  ).rows.map((row) => Object.values(row));

it("届いた月だけを入れ替え、届かない古い月は残す", async () => {
  await receive([
    { month: "2026-10", type: "expense", category: "食費", amount: 1000 },
    { month: "2026-11", type: "expense", category: "食費", amount: 2000 },
    { month: "2026-11", type: "expense", category: "未分類", amount: 300 },
    { month: "2026-11", type: "income", category: "収入", amount: 5000 },
  ]);
  await receive([
    { month: "2026-11", type: "expense", category: "食費", amount: 2300 },
    { month: "2026-11", type: "income", category: "収入", amount: 5000 },
    { month: "2026-12", type: "expense", category: "食費", amount: 400 },
  ]);
  expect(await saved()).toEqual([
    ["2026-10", "expense", "食費", 1000, 1],
    ["2026-11", "expense", "食費", 2300, 2],
    ["2026-11", "income", "収入", 5000, 2],
    ["2026-12", "expense", "食費", 400, 2],
  ]);
});

it("月次集計が0件なら、何も変えない", async () => {
  await receive([{ month: "2026-11", type: "expense", category: "食費", amount: 2000 }]);
  await receive([]);
  expect(await saved()).toEqual([["2026-11", "expense", "食費", 2000, 1]]);
});
