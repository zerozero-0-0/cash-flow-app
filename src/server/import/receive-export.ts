import { createHash } from "node:crypto";
import { and, eq, gt, ne, sql } from "drizzle-orm";
import { type ExportPayload, exportPayloadSchema } from "../../shared/export-payload.ts";
import type { Db } from "../db/client.ts";
import { rawExports } from "../db/schema.ts";
import { importAnalyses } from "./analyses.ts";
import { importEvents } from "./events.ts";
import { importMfMonthlyTotals } from "./mf-monthly-totals.ts";
import { importTransactions } from "./transactions.ts";

type Problem = { path: string; message: string };
/** DBのトランザクション。明細（transactions）とは別のもの */
type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** 送信元とサーバーの時計のずれとして許す時間 */
const CLOCK_SKEW_MS = 10 * 60 * 1000;

/**
 * 届いた本文を検査して原本を保存し、問題がなければ各表に取り込む。
 * 途中で失敗したら、原本も含めて何も残さない
 */
export async function receiveExport(db: Db, body: string) {
  const bodySha256 = createHash("sha256").update(body).digest("hex");
  const parsed = parse(body);

  return db.transaction(async (dbTransaction) => {
    // 同時に届いても1件ずつ処理する。番号は、このアプリの中で重ならなければ何でもよい
    await dbTransaction.execute(sql`select pg_advisory_xact_lock(1)`);

    const payload = parsed.payload;
    if (payload) {
      const [same] = await dbTransaction
        .select()
        .from(rawExports)
        .where(and(eq(rawExports.exportId, payload.export_id), ne(rawExports.status, "rejected")));
      // 返事が届かずに同じものが再送された場合。取り込まず、前回と同じ返事をする
      if (same?.bodySha256 === bodySha256) return { status: same.status, result: same.result };
      if (same) parsed.problems.push({ path: "export_id", message: "同じIDで内容が違います" });
      parsed.problems.push(...(await checkExportedAt(dbTransaction, payload)));
    }

    const original = {
      // PostgreSQLのtextに入らないNUL文字だけは置き換える
      body: body.replaceAll("\0", "\uFFFD"),
      bodySha256,
      exportId: payload?.export_id,
      exportedAt: payload && new Date(payload.exported_at),
      rangeFrom: payload?.range.from,
      rangeTo: payload?.range.to,
    };
    if (!payload || parsed.problems.length > 0) {
      const result = { problems: parsed.problems };
      await dbTransaction.insert(rawExports).values({ ...original, status: "rejected", result });
      return { status: "rejected" as const, result };
    }

    const [saved] = await dbTransaction
      .insert(rawExports)
      .values({ ...original, status: "accepted", result: {} })
      .returning({ id: rawExports.id });
    const rawExportId = saved!.id;
    await importTransactions(dbTransaction, rawExportId, payload);
    const result = await importEvents(dbTransaction, payload);
    await importMfMonthlyTotals(dbTransaction, rawExportId, payload);
    await importAnalyses(dbTransaction, rawExportId, payload);
    await dbTransaction.update(rawExports).set({ result }).where(eq(rawExports.id, rawExportId));
    return { status: "accepted" as const, result };
  });
}

function parse(body: string): { payload?: ExportPayload; problems: Problem[] } {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return { problems: [{ path: "", message: "JSONとして読めません" }] };
  }
  const { data, error } = exportPayloadSchema.safeParse(json);
  const problems = (error?.issues ?? []).map(({ code, path, message }) => ({
    path: path.join("."),
    // 元の文言には届いた項目名がそのまま入る。店名が漏れたり、DBに保存できない文字が混ざったりする
    message: code === "unrecognized_keys" ? "知らない項目があります" : message,
  }));
  return { payload: data, problems };
}

async function checkExportedAt(
  dbTransaction: DbTransaction,
  payload: ExportPayload,
): Promise<Problem[]> {
  const exportedAt = new Date(payload.exported_at);
  // 未来の日時を採用すると、その後に届く正しいデータがすべて古いとみなされる
  if (exportedAt.getTime() > Date.now() + CLOCK_SKEW_MS) {
    return [{ path: "exported_at", message: "未来の日時です" }];
  }
  const [newer] = await dbTransaction
    .select({ id: rawExports.id })
    .from(rawExports)
    .where(and(eq(rawExports.status, "accepted"), gt(rawExports.exportedAt, exportedAt)))
    .limit(1);
  return newer ? [{ path: "exported_at", message: "これより新しいデータを取り込み済みです" }] : [];
}
