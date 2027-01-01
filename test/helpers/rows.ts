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

export async function addEvent(db: Db, name: string, kind: string) {
  const [row] = await db.insert(schema.events).values({ name, kind }).returning();
  return row!.id;
}
