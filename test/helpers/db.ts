import { sql } from "drizzle-orm";
import { Client } from "pg";
import { connect, runMigrations } from "../../src/server/db/client.ts";

const BASE_URL =
  process.env.DATABASE_URL ?? "postgres://cashflow:cashflow@127.0.0.1:55432/cashflow";
const TEST_DB = "cashflow_test";

/** シードを入れた開発用DBを壊さないよう、テスト専用のDBを使う */
export async function openTestDb() {
  const admin = new Client({ connectionString: BASE_URL });
  await admin.connect();
  try {
    const found = await admin.query("select 1 from pg_database where datname = $1", [TEST_DB]);
    if (found.rowCount === 0) await admin.query(`create database ${TEST_DB}`);
  } finally {
    await admin.end();
  }

  const url = new URL(BASE_URL);
  url.pathname = `/${TEST_DB}`;
  const connection = connect(url.href);
  await runMigrations(connection.db);
  return {
    ...connection,
    reset: () =>
      connection.db.execute(sql`
        truncate ingestions, dim_accounts, dim_categories, dim_labels, fact_transactions,
          bridge_transaction_labels, label_ledger, fact_monthly_summaries, analyses restart identity cascade
      `),
  };
}
