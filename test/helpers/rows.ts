import type { Db } from "../../src/server/db/client.ts";
import * as schema from "../../src/server/db/schema.ts";

export async function addRawExport(
  db: Db,
  from: string,
  to: string,
  values: Partial<typeof schema.rawExports.$inferInsert> = {},
) {
  const [row] = await db
    .insert(schema.rawExports)
    .values({
      status: "accepted",
      body: "{}",
      bodySha256: "x",
      result: {},
      exportId: `${from}/${to}`,
      // 期間の末日の21時（日本時間）に書き出した想定。その日のうちなら何時でもよい
      exportedAt: new Date(`${to}T21:00:00+09:00`),
      rangeFrom: from,
      rangeTo: to,
      ...values,
    })
    .returning();
  return row!.id;
}

export async function addTransaction(
  db: Db,
  rawExportId: number,
  values: { date: string; amount: number } & Partial<typeof schema.transactions.$inferInsert>,
) {
  const [account] = await db
    .insert(schema.accounts)
    .values({ institutionName: "みどり銀行", name: "普通" })
    .onConflictDoUpdate({
      target: [schema.accounts.institutionName, schema.accounts.name],
      set: { name: "普通" },
    })
    .returning();
  const [category] = await db
    .insert(schema.categories)
    .values({ category: "食費", subcategory: "食料品" })
    .onConflictDoUpdate({
      target: [schema.categories.category, schema.categories.subcategory],
      set: { category: "食費" },
    })
    .returning();
  await db.insert(schema.transactions).values({
    rawExportId,
    contentHash: `${values.date}-${values.amount}`,
    occurrenceNo: 1,
    accountId: account!.id,
    categoryId: category!.id,
    description: "架空ストア",
    type: "expense",
    ...values,
  });
}

export async function addEvent(db: Db, name: string, kind: string) {
  const [row] = await db.insert(schema.events).values({ name, kind }).returning();
  return row!.id;
}

export const addMfMonthlyTotal = (
  db: Db,
  rawExportId: number,
  month: string,
  amount: number,
  type: "expense" | "income" = "expense",
) =>
  db.insert(schema.mfMonthlyTotals).values({ month, type, category: "食費", amount, rawExportId });
