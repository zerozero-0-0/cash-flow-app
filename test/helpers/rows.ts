import type { Db } from "../../src/server/db/client.ts";
import * as s from "../../src/server/db/schema.ts";

export async function addIngestion(
  db: Db,
  from: string,
  to: string,
  values: Partial<typeof s.ingestions.$inferInsert> = {},
) {
  const [row] = await db
    .insert(s.ingestions)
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
  ingestionId: number,
  values: { date: string; amount: number } & Partial<typeof s.factTransactions.$inferInsert>,
) {
  const [account] = await db
    .insert(s.dimAccounts)
    .values({ institutionName: "みどり銀行", name: "普通" })
    .onConflictDoUpdate({
      target: [s.dimAccounts.institutionName, s.dimAccounts.name],
      set: { name: "普通" },
    })
    .returning();
  const [category] = await db
    .insert(s.dimCategories)
    .values({ category: "食費", subcategory: "食料品" })
    .onConflictDoUpdate({
      target: [s.dimCategories.category, s.dimCategories.subcategory],
      set: { category: "食費" },
    })
    .returning();
  const [row] = await db
    .insert(s.factTransactions)
    .values({
      ingestionId,
      contentHash: `${values.date}-${values.amount}`,
      occurrenceNo: 1,
      accountId: account!.id,
      categoryId: category!.id,
      description: "架空ストア",
      type: "expense",
      ...values,
    })
    .returning();
  return row!.id;
}

export async function addLabel(db: Db, name: string, parentId: number | null = null) {
  const [row] = await db
    .insert(s.dimLabels)
    .values({ name, parentId, isDefined: true })
    .returning();
  return row!.id;
}

export const addSummary = (
  db: Db,
  ingestionId: number,
  month: string,
  amount: number,
  type: "expense" | "income" = "expense",
) =>
  db.insert(s.factMonthlySummaries).values({ month, type, category: "食費", amount, ingestionId });
