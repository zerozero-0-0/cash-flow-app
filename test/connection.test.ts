import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { connect } from "../src/server/db/client.ts";

it("PostgreSQLに接続してクエリを実行できる", async () => {
  const url = process.env.DATABASE_URL ?? "postgres://cashflow:cashflow@127.0.0.1:55432/cashflow";
  const { db, close } = connect(url);
  try {
    const { rows } = await db.execute(sql`select 1 as one`);
    expect(rows).toEqual([{ one: 1 }]);
  } finally {
    await close();
  }
});
