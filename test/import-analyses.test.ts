import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { importAnalyses } from "../src/server/import/analyses.ts";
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

async function receive(analyses: ExportPayload["analyses"]) {
  const rawExportId = await addRawExport(testDb.db, "2026-12-01", "2026-12-20", {
    exportId: randomUUID(),
  });
  await importAnalyses(testDb.db, rawExportId, { analyses });
}

it("期間の違う分析文をまとめて保存し、書き直す前の分析文も残す", async () => {
  await receive([
    { from: "2026-12-14", to: "2026-12-20", markdown: "架空の週の分析" },
    { from: "2026-11-01", to: "2026-11-30", markdown: "架空の月の分析" },
  ]);
  await receive([{ from: "2026-12-14", to: "2026-12-20", markdown: "書き直した分析" }]);
  await receive([]);
  const { rows } = await testDb.db.execute(sql`
    select raw_export_id::int, period_from::text, period_to::text, markdown
    from analyses order by raw_export_id, period_from
  `);
  expect(rows.map((row) => Object.values(row))).toEqual([
    [1, "2026-11-01", "2026-11-30", "架空の月の分析"],
    [1, "2026-12-14", "2026-12-20", "架空の週の分析"],
    [2, "2026-12-14", "2026-12-20", "書き直した分析"],
  ]);
});
