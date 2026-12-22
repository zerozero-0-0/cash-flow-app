import { asc, DrizzleQueryError, eq } from "drizzle-orm";
import { connect, type Db, runMigrations } from "./db/client.ts";
import { ingestions } from "./db/schema.ts";
import { requireEnv } from "./env.ts";
import { describeError } from "./errors.ts";
import { approve, dismiss, rebuild } from "./ingest/ingest.ts";
import type { IngestResult } from "./ingest/types.ts";

const USAGE = `使い方: node src/server/cli.ts <コマンド>
  migrate       マイグレーションを適用する
  held          保留中の受信を一覧する
  approve <id>  保留中の受信を取り込む
  dismiss <id>  保留中の受信を取り込まずに片付ける
  rebuild       採用済みの受信から、分析用の表を作り直す`;

function parseId(value: string | undefined): number {
  const id = Number(value);
  if (!value || !Number.isInteger(id) || id < 1) throw new Error("受信のIDを指定してください");
  return id;
}

async function listHeld(db: Db) {
  const rows = await db
    .select()
    .from(ingestions)
    .where(eq(ingestions.status, "held"))
    .orderBy(asc(ingestions.id));
  if (rows.length === 0) console.log("保留中の受信はありません");
  for (const row of rows) {
    const { holds } = row.result as IngestResult;
    console.log(`${row.id}  ${row.rangeFrom}〜${row.rangeTo}  ${holds.join(" / ")}`);
  }
}

async function run(db: Db, command: string, argument: string | undefined) {
  switch (command) {
    case "migrate":
      await runMigrations(db);
      return console.log("マイグレーションを適用しました");
    case "held":
      return listHeld(db);
    case "approve": {
      const result = await approve(db, parseId(argument));
      if (result.status === "held") {
        return console.log(
          [
            "保留の理由が増えていたため、取り込んでいません。確認してから、もう一度承認してください",
            ...result.holds,
          ].join("\n"),
        );
      }
      return console.log(["取り込みました", ...result.warnings].join("\n"));
    }
    case "dismiss":
      await dismiss(db, parseId(argument));
      return console.log("片付けました");
    case "rebuild":
      return console.log(`${await rebuild(db)}件の受信から作り直しました`);
    default:
      throw new Error(USAGE);
  }
}

const [command = "", argument] = process.argv.slice(2);
const { db, close } = connect(requireEnv("DATABASE_URL"));
try {
  await run(db, command, argument);
} catch (error) {
  console.error(
    error instanceof DrizzleQueryError || !(error instanceof Error)
      ? describeError(error)
      : error.message,
  );
  process.exitCode = 1;
} finally {
  await close();
}
