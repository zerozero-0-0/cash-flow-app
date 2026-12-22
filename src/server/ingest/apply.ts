import { createHash } from "node:crypto";
import { and, between, count, eq, gt, inArray, notExists, notInArray, sql } from "drizzle-orm";
import { monthsBetween, toJstDate } from "../../shared/date.ts";
import {
  contentKey,
  coversWholeMonth,
  normalize,
  type Payload,
  type TransactionIdentity,
} from "../../shared/payload.ts";
import type { Tx } from "../db/client.ts";
import {
  analyses,
  bridgeTransactionLabels,
  dimAccounts,
  dimCategories,
  dimLabels,
  factMonthlySummaries,
  factTransactions,
  labelLedger,
} from "../db/schema.ts";
import { type LedgerEntry, planLabels, type StoredTransaction } from "./labels.ts";
import { emptyResult, type IngestResult, type Reconciliation } from "./types.ts";

const MAX_WARNINGS = 100;
const TYPE_NAMES = { expense: "支出", income: "収入" } as const;

const total = (rows: { type: string; amount: number }[], type: string) =>
  rows.filter((r) => r.type === type).reduce((sum, r) => sum + r.amount, 0);

export const contentHash = (t: TransactionIdentity) =>
  createHash("sha256").update(contentKey(t)).digest("hex");
const keyOf = (hash: string, seq: number) => `${hash}#${seq}`;
const looseKey = (t: Omit<TransactionIdentity, "date" | "description">) =>
  JSON.stringify([normalize(t.institution_name), normalize(t.account_name), t.amount, t.type]);

/** PostgreSQLの1文あたりのパラメータ数の上限を超えないように分ける */
async function inChunks<T>(rows: T[], run: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += 1000) await run(rows.slice(i, i + 1000));
}

async function readLedger(tx: Tx): Promise<LedgerEntry[]> {
  const rows = await tx.select().from(labelLedger);
  return rows.map((row) => {
    const identity = {
      date: row.date,
      institution_name: row.institutionName,
      account_name: row.accountName,
      description: row.description,
      amount: row.amount,
      type: row.type,
    };
    return {
      ...identity,
      key: keyOf(row.contentHash, row.seq),
      looseKey: looseKey(identity),
      excluded: row.excluded,
      labels: row.labels,
    };
  });
}

async function replaceLedger(tx: Tx, entries: LedgerEntry[]) {
  await tx.delete(labelLedger);
  await inChunks(entries, (chunk) =>
    tx.insert(labelLedger).values(
      chunk.map((e) => {
        const [hash, seq] = e.key.split("#") as [string, string];
        return {
          contentHash: hash,
          seq: Number(seq),
          date: e.date,
          institutionName: e.institution_name,
          accountName: e.account_name,
          description: e.description,
          amount: e.amount,
          type: e.type,
          excluded: e.excluded,
          labels: e.labels,
        };
      }),
    ),
  );
}

/** 同じ内容の明細の件数。1件だけのものは含まない */
async function countDuplicates(tx: Tx): Promise<Map<string, number>> {
  const rows = await tx
    .select({ hash: factTransactions.contentHash, n: count() })
    .from(factTransactions)
    .groupBy(factTransactions.contentHash)
    .having(gt(count(), 1));
  return new Map(rows.map((row) => [row.hash, row.n]));
}

async function replaceTransactions(tx: Tx, ingestionId: number, payload: Payload) {
  const { range } = payload;
  // 表記の揺れで口座やカテゴリが割れないようにする
  const transactions = payload.transactions.map((t) => ({
    ...t,
    institution_name: normalize(t.institution_name),
    account_name: normalize(t.account_name),
    category: normalize(t.category),
    subcategory: normalize(t.subcategory),
  }));
  await tx.delete(factTransactions).where(between(factTransactions.date, range.from, range.to));

  await inChunks(transactions, (chunk) =>
    tx
      .insert(dimAccounts)
      .values(chunk.map((t) => ({ institutionName: t.institution_name, name: t.account_name })))
      .onConflictDoNothing(),
  );
  await inChunks(transactions, (chunk) =>
    tx
      .insert(dimCategories)
      .values(chunk.map((t) => ({ category: t.category, subcategory: t.subcategory })))
      .onConflictDoNothing(),
  );
  const accountIds = new Map(
    (await tx.select().from(dimAccounts)).map((a) => [
      JSON.stringify([a.institutionName, a.name]),
      a.id,
    ]),
  );
  const categoryIds = new Map(
    (await tx.select().from(dimCategories)).map((c) => [
      JSON.stringify([c.category, c.subcategory]),
      c.id,
    ]),
  );

  const lastSeq = new Map<string, number>();
  const rows = transactions.map((t) => {
    const hash = contentHash(t);
    const seq = (lastSeq.get(hash) ?? 0) + 1;
    lastSeq.set(hash, seq);
    return {
      ingestionId,
      contentHash: hash,
      seq,
      date: t.date,
      accountId: accountIds.get(JSON.stringify([t.institution_name, t.account_name]))!,
      categoryId: categoryIds.get(JSON.stringify([t.category, t.subcategory]))!,
      description: t.description,
      amount: t.amount,
      type: t.type,
    };
  });
  await inChunks(rows, (chunk) => tx.insert(factTransactions).values(chunk));
}

/** ラベルの定義を入れ替え、名前からIDを引く表を返す */
async function replaceLabelDefinitions(tx: Tx, payload: Payload, usedNames: Set<string>) {
  const definitions = payload.label_definitions;
  const defined = new Set(definitions.map((d) => d.name));
  await tx.update(dimLabels).set({ isDefined: false, parentId: null });
  const rows = [...new Set([...defined, ...usedNames])].map((name) => ({
    name,
    isDefined: defined.has(name),
  }));
  await inChunks(rows, (chunk) =>
    tx
      .insert(dimLabels)
      .values(chunk)
      .onConflictDoUpdate({
        target: dimLabels.name,
        set: { isDefined: sql`excluded.is_defined` },
      }),
  );
  const ids = new Map((await tx.select().from(dimLabels)).map((l) => [l.name, l.id]));
  for (const { name, parent } of definitions) {
    if (parent === null) continue;
    await tx
      .update(dimLabels)
      .set({ parentId: ids.get(parent)! })
      .where(eq(dimLabels.name, name));
  }
  return ids;
}

async function replaceLabels(tx: Tx, payload: Payload, duplicatesBefore: Map<string, number>) {
  const stored = await tx
    .select({
      id: factTransactions.id,
      contentHash: factTransactions.contentHash,
      seq: factTransactions.seq,
      date: factTransactions.date,
      amount: factTransactions.amount,
      type: factTransactions.type,
      institution_name: dimAccounts.institutionName,
      account_name: dimAccounts.name,
    })
    .from(factTransactions)
    .innerJoin(dimAccounts, eq(dimAccounts.id, factTransactions.accountId))
    .orderBy(factTransactions.id);
  const transactions: StoredTransaction[] = stored.map((t) => ({
    id: t.id,
    key: keyOf(t.contentHash, t.seq),
    looseKey: looseKey(t),
    date: t.date,
  }));
  const defined = new Set(payload.label_definitions.map((d) => d.name));
  const plan = planLabels(
    payload.labels.map((l) => ({ ...l, key: keyOf(contentHash(l), l.seq), looseKey: looseKey(l) })),
    await readLedger(tx),
    transactions,
    defined,
  );
  await replaceLedger(tx, plan.ledger);

  const excluded = new Set(plan.excludedIds);
  const countsNow = Map.groupBy(stored, (t) => t.contentHash);
  for (const [hash, before] of duplicatesBefore) {
    const rows = countsNow.get(hash) ?? [];
    if (rows.length >= before || !rows.some((t) => excluded.has(t.id))) continue;
    plan.warnings.push(
      `同じ内容の明細が${before}件から${rows.length}件に減りました。残った明細の除外が正しいか確認してください（${rows[0]!.date} ${rows[0]!.amount}円）`,
    );
  }

  const lost = await tx
    .select({ name: dimLabels.name })
    .from(dimLabels)
    .where(and(eq(dimLabels.isDefined, true), notInArray(dimLabels.name, [...defined])));
  if (lost.length > 0) {
    const names = lost.map((l) => `「${l.name}」`).join("");
    plan.warnings.push(`ラベルの定義と親子関係がなくなりました：${names}`);
  }

  await tx.delete(bridgeTransactionLabels);
  const labelIds = await replaceLabelDefinitions(
    tx,
    payload,
    new Set(plan.assignments.map((a) => a.name)),
  );
  await inChunks(plan.assignments, (chunk) =>
    tx.insert(bridgeTransactionLabels).values(
      chunk.map(({ transactionId, name, status }) => ({
        transactionId,
        labelId: labelIds.get(name)!,
        status,
      })),
    ),
  );
  await tx.delete(dimLabels).where(
    and(
      eq(dimLabels.isDefined, false),
      notExists(
        tx
          .select({ one: sql`1` })
          .from(bridgeTransactionLabels)
          .where(eq(bridgeTransactionLabels.labelId, dimLabels.id)),
      ),
    ),
  );

  await tx
    .update(factTransactions)
    .set({ excluded: false })
    .where(eq(factTransactions.excluded, true));
  await inChunks(plan.excludedIds, (chunk) =>
    tx.update(factTransactions).set({ excluded: true }).where(inArray(factTransactions.id, chunk)),
  );
  return plan;
}

/** 月次集計を入れ替え、以前より減った月の警告を返す */
async function replaceSummaries(tx: Tx, ingestionId: number, payload: Payload): Promise<string[]> {
  const months = [...new Set(payload.monthly_summary.map((s) => s.month))];
  if (months.length === 0) return [];
  const before = await tx
    .select()
    .from(factMonthlySummaries)
    .where(inArray(factMonthlySummaries.month, months));
  const warnings = months.flatMap((month) =>
    (["expense", "income"] as const).flatMap((type) => {
      const old = total(
        before.filter((s) => s.month === month),
        type,
      );
      const now = total(
        payload.monthly_summary.filter((s) => s.month === month),
        type,
      );
      if (now >= old) return [];
      return [`${month} の${TYPE_NAMES[type]}の月次集計が、${old}円から${now}円に減りました`];
    }),
  );
  await tx.delete(factMonthlySummaries).where(inArray(factMonthlySummaries.month, months));
  await inChunks(payload.monthly_summary, (chunk) =>
    tx.insert(factMonthlySummaries).values(chunk.map((s) => ({ ...s, ingestionId }))),
  );
  return warnings;
}

/** 明細の合計とMEの月次集計を比べる。MEの集計には除外の指定がないため、除外分も含める */
export function reconcile(payload: Payload): Reconciliation[] {
  const { range, transactions, monthly_summary } = payload;
  const exportedOn = toJstDate(new Date(payload.exported_at));
  return monthsBetween(range.from, range.to)
    .filter((month) => coversWholeMonth(range, month, exportedOn))
    .filter((month) => monthly_summary.some((s) => s.month === month))
    .flatMap((month) => {
      const details = transactions.filter((t) => t.date.startsWith(month));
      const summaries = monthly_summary.filter((s) => s.month === month);
      return (["expense", "income"] as const).map((type) => ({
        month,
        type,
        detail: total(details, type),
        summary: total(summaries, type),
      }));
    });
}

export async function applyPayload(
  tx: Tx,
  ingestionId: number,
  payload: Payload,
): Promise<IngestResult> {
  const duplicatesBefore = await countDuplicates(tx);
  await replaceTransactions(tx, ingestionId, payload);
  const plan = await replaceLabels(tx, payload, duplicatesBefore);
  const summaryWarnings = await replaceSummaries(tx, ingestionId, payload);
  if (payload.analysis) {
    await tx.insert(analyses).values({
      ingestionId,
      periodFrom: payload.analysis.from,
      periodTo: payload.analysis.to,
      markdown: payload.analysis.markdown,
    });
  }

  const reconciliation = reconcile(payload);
  const gaps = reconciliation
    .filter((r) => r.detail !== r.summary)
    .map(
      (r) =>
        `${r.month} の${TYPE_NAMES[r.type]}が、MEの月次集計とずれています（明細 ${r.detail}円、集計 ${r.summary}円）`,
    );
  const warnings = [...gaps, ...summaryWarnings, ...plan.warnings];
  if (warnings.length > MAX_WARNINGS) {
    const rest = warnings.length - MAX_WARNINGS;
    warnings.splice(MAX_WARNINGS, rest, `ほか${rest}件の警告`);
  }
  return {
    ...emptyResult("accepted"),
    warnings,
    counts: {
      transactions: payload.transactions.length,
      labels: plan.assignments.length,
      needs_review: plan.assignments.filter((a) => a.status === "needs_review").length,
      unmatched_labels: plan.unmatched,
    },
    reconciliation,
  };
}
