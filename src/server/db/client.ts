import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

export function connect(connectionString: string) {
  const pool = new Pool({ connectionString, max: 5 });
  // 待機中の接続が切れたときにプロセスごと落ちるのを防ぐ
  // 接続先などが入りうるため、エラーの文言は出さずコードだけを残す
  pool.on("error", (error: Error & { code?: string }) =>
    console.error("PostgreSQLの接続が切れました", error.code ?? "コードなし"),
  );
  return { db: drizzle(pool), close: () => pool.end() };
}

export type Db = ReturnType<typeof connect>["db"];

export async function runMigrations(db: Db) {
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL("../../../drizzle", import.meta.url)),
  });
}
