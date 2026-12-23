import { connect, runMigrations } from "./db/client.ts";
import { requireEnv } from "./env.ts";

const { db, close } = connect(requireEnv("DATABASE_URL"));
try {
  await runMigrations(db);
  console.log("マイグレーションを適用しました");
} finally {
  await close();
}
