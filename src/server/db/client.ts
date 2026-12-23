import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

export function connect(connectionString: string) {
  const pool = new Pool({ connectionString, max: 5 });
  // 待機中の接続が切れたときにプロセスごと落ちるのを防ぐ
  pool.on("error", (error) => console.error("PostgreSQLの待機中の接続でエラー:", error.message));
  return { db: drizzle(pool), close: () => pool.end() };
}
