import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { connect } from "../src/server/db/client.ts";
import { requireEnv } from "../src/server/env.ts";

it("PostgreSQLに接続してクエリを実行できる", async () => {
  const { db, close } = connect(requireEnv("DATABASE_URL"));
  try {
    const { rows } = await db.execute(sql`select 1 as one`);
    expect(rows).toEqual([{ one: 1 }]);
  } finally {
    await close();
  }
});
