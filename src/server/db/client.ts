import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import * as schema from "./schema.ts";

export function connect(connectionString: string) {
  const pool = new Pool({ connectionString, max: 5 });
  // 待機中の接続が切れたときにプロセスごと落ちるのを防ぐ
  pool.on("error", (error) => console.error("PostgreSQLの待機中の接続でエラー:", error.message));
  // 使用中の接続が切れたときのエラーは pool には届かず、放っておくとプロセスごと落ちる
  pool.on("connect", (client) => {
    client.on("error", (error) => console.error("PostgreSQLの接続でエラー:", error.message));
  });
  return { db: drizzle(pool, { schema }), close: () => pool.end() };
}

export type Db = ReturnType<typeof connect>["db"];
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export async function runMigrations(db: Db) {
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL("../../../drizzle", import.meta.url)),
  });
}
