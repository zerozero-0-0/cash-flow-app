import { createHash } from "node:crypto";
import { and, asc, count, desc, eq, gte, inArray, lte, ne, or, sql } from "drizzle-orm";
import { lastDayOf, monthsBetween } from "../../shared/date.ts";
import { type Payload, payloadSchema } from "../../shared/payload.ts";
import type { Db, Tx } from "../db/client.ts";
import {
  analyses,
  bridgeTransactionLabels,
  dimAccounts,
  dimCategories,
  dimLabels,
  factMonthlySummaries,
  factTransactions,
  ingestions,
  labelLedger,
} from "../db/schema.ts";
import { applyPayload, contentHash } from "./apply.ts";
import { emptyResult, type IngestResponse, type IngestResult } from "./types.ts";

const MAX_ERRORS = 50;
const CLOCK_SKEW_MS = 60 * 60 * 1000;
/** 件数が少ない月は普段の変動でも半減しうるため、急減とみなさない */
const DROP_MIN_COUNT = 10;
const DROP_RATIO = 0.5;

/** 同時に取り込むと削除と挿入が混ざるため、1件ずつ処理する */
const lock = (tx: Tx) => tx.execute(sql`select pg_advisory_xact_lock(727001)`);

async function findStale(tx: Tx, payload: Payload): Promise<string | null> {
  const [latest] = await tx
    .select({ exportedAt: ingestions.exportedAt })
    .from(ingestions)
    .where(eq(ingestions.status, "accepted"))
    .orderBy(desc(ingestions.exportedAt))
    .limit(1);
  if (!latest?.exportedAt || latest.exportedAt < new Date(payload.exported_at)) return null;
  return `取り込み済みのデータ（${latest.exportedAt.toISOString()}）より新しくありません`;
}

async function findErrors(tx: Tx, payload: Payload, now: Date): Promise<string[]> {
  const errors: string[] = [];
  const exportedAt = new Date(payload.exported_at);
  if (exportedAt.getTime() > now.getTime() + CLOCK_SKEW_MS) {
    errors.push("exported_at が未来の日時です");
  }
  const stale = await findStale(tx, payload);
  if (stale) errors.push(stale);
  return errors;
}

async function findHolds(tx: Tx, payload: Payload): Promise<string[]> {
  const holds: string[] = [];
  // 承認済みの明細は翌週以降も届くため、増えた分だけを数える
  const negatives = Map.groupBy(
    payload.transactions.filter((t) => t.amount < 0),
    contentHash,
  );
  if (negatives.size > 0) {
    const stored = await tx
      .select({ hash: factTransactions.contentHash, n: count() })
      .from(factTransactions)
      .where(inArray(factTransactions.contentHash, [...negatives.keys()]))
      .groupBy(factTransactions.contentHash);
    const before = new Map(stored.map((row) => [row.hash, row.n]));
    const added = [...negatives]
      .map(([hash, rows]) => Math.max(0, rows.length - (before.get(hash) ?? 0)))
      .reduce((sum, n) => sum + n, 0);
    if (added > 0) holds.push(`負の金額の明細が新しく${added}件あります`);
  }

  const { range, transactions } = payload;
  for (const month of monthsBetween(range.from, range.to)) {
    const from = range.from > `${month}-01` ? range.from : `${month}-01`;
    const to = range.to < lastDayOf(month) ? range.to : lastDayOf(month);
    const [stored] = await tx
      .select({ n: count() })
      .from(factTransactions)
      .where(and(gte(factTransactions.date, from), lte(factTransactions.date, to)));
    const before = stored?.n ?? 0;
    const after = transactions.filter((t) => t.date.startsWith(month)).length;
    if (before >= DROP_MIN_COUNT && after < before * DROP_RATIO) {
      holds.push(`${month} の明細が${before}件から${after}件に減っています`);
    }
  }
  return holds;
}

/** 受信した項目名などが入る文言を、PostgreSQLに保存できる形にする */
const storable = (text: string) => text.toWellFormed().replaceAll("\0", "\uFFFD");

function parseBody(body: string): { payload: Payload } | { errors: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return { errors: ["JSONとして読めません"] };
  }
  const parsed = payloadSchema.safeParse(raw);
  if (parsed.success) return { payload: parsed.data };
  const errors = parsed.error.issues.map((i) => storable(`${i.path.join(".")}: ${i.message}`));
  const rest = errors.length - MAX_ERRORS;
  return { errors: rest > 0 ? [...errors.slice(0, MAX_ERRORS), `ほか${rest}件`] : errors };
}

function parseStored(body: string): Payload {
  return payloadSchema.parse(JSON.parse(body));
}

/** body は受信した本文そのもの */
export async function ingest(db: Db, body: string, now = new Date()): Promise<IngestResponse> {
  const bodySha256 = createHash("sha256").update(body).digest("hex");
  const parsed = parseBody(body);

  return db.transaction(async (tx) => {
    await lock(tx);
    // textにはNUL文字そのものを保存できない。正しいJSONには現れないので置き換えてよい
    const base = { body: body.replaceAll("\0", "\uFFFD"), bodySha256 };
    const reject = async (errors: string[]): Promise<IngestResponse> => {
      const result = { ...emptyResult("rejected"), errors };
      const [row] = await tx
        .insert(ingestions)
        .values({ ...base, status: "rejected", result })
        .returning({ id: ingestions.id });
      return { ...result, ingestion_id: row!.id, duplicate: false };
    };

    if ("errors" in parsed) return reject(parsed.errors);
    const { payload } = parsed;

    const [existing] = await tx
      .select()
      .from(ingestions)
      .where(
        and(
          eq(ingestions.exportId, payload.export_id),
          // 破棄したものと同じ内容なら、再び保留にせず破棄済みと答える
          or(ne(ingestions.status, "rejected"), eq(ingestions.bodySha256, bodySha256)),
        ),
      )
      .orderBy(desc(ingestions.id));
    if (existing) {
      if (existing.bodySha256 !== bodySha256) {
        return reject(["同じ export_id で内容の違うデータを受信済みです"]);
      }
      const result = existing.result as IngestResult;
      return { ...result, ingestion_id: existing.id, duplicate: true };
    }

    const errors = await findErrors(tx, payload, now);
    if (errors.length > 0) return reject(errors);

    const holds = await findHolds(tx, payload);
    const status = holds.length > 0 ? "held" : "accepted";
    const [row] = await tx
      .insert(ingestions)
      .values({
        ...base,
        status,
        result: { ...emptyResult(status), holds },
        exportId: payload.export_id,
        exportedAt: new Date(payload.exported_at),
        rangeFrom: payload.range.from,
        rangeTo: payload.range.to,
        scriptSha256: payload.script_sha256,
      })
      .returning({ id: ingestions.id });
    const id = row!.id;
    if (status === "held") {
      return { ...emptyResult("held"), holds, ingestion_id: id, duplicate: false };
    }

    const result = await applyPayload(tx, id, payload);
    await tx.update(ingestions).set({ result }).where(eq(ingestions.id, id));
    return { ...result, ingestion_id: id, duplicate: false };
  });
}

async function readHeld(tx: Tx, id: number) {
  const [row] = await tx.select().from(ingestions).where(eq(ingestions.id, id));
  if (!row) throw new Error(`受信 ${id} はありません`);
  if (row.status !== "held") throw new Error(`受信 ${id} は保留中ではありません（${row.status}）`);
  return row;
}

/** 保留中の受信を、人が確認したうえで取り込む。保留の理由が増えていれば、取り込まずに返す */
export async function approve(db: Db, id: number): Promise<IngestResult> {
  return db.transaction(async (tx) => {
    await lock(tx);
    const row = await readHeld(tx, id);
    const payload = parseStored(row.body);
    const stale = await findStale(tx, payload);
    if (stale) throw new Error(stale);
    const known = (row.result as IngestResult).holds;
    const holds = await findHolds(tx, payload);
    if (holds.some((reason) => !known.includes(reason))) {
      const result = { ...emptyResult("held"), holds };
      await tx.update(ingestions).set({ result }).where(eq(ingestions.id, id));
      return result;
    }
    const result = { ...(await applyPayload(tx, id, payload)), holds };
    await tx.update(ingestions).set({ status: "accepted", result }).where(eq(ingestions.id, id));
    return result;
  });
}

/** 保留中の受信を取り込まずに片付ける */
export async function dismiss(db: Db, id: number): Promise<void> {
  await db.transaction(async (tx) => {
    await lock(tx);
    const row = await readHeld(tx, id);
    const result = { ...(row.result as IngestResult), status: "rejected" as const };
    await tx.update(ingestions).set({ status: "rejected", result }).where(eq(ingestions.id, id));
  });
}

/** 分析用の表を空にし、採用済みの受信JSONから作り直す */
export async function rebuild(db: Db): Promise<number> {
  return db.transaction(async (tx) => {
    await lock(tx);
    for (const table of [
      analyses,
      bridgeTransactionLabels,
      factTransactions,
      factMonthlySummaries,
      labelLedger,
      dimLabels,
      dimAccounts,
      dimCategories,
    ]) {
      await tx.delete(table);
    }
    const ids = await tx
      .select({ id: ingestions.id })
      .from(ingestions)
      .where(eq(ingestions.status, "accepted"))
      .orderBy(asc(ingestions.exportedAt));
    for (const { id } of ids) {
      const [row] = await tx
        .select({ body: ingestions.body })
        .from(ingestions)
        .where(eq(ingestions.id, id));
      await applyPayload(tx, id, parseStored(row!.body));
    }
    return ids.length;
  });
}
