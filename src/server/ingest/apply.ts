import { createHash } from "node:crypto";
import { and, between, eq, inArray, notExists, sql } from "drizzle-orm";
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
} from "../db/schema.ts";
import { planLabels, type Protected, type StoredTransaction } from "./labels.ts";
import { emptyResult, type IngestResult, type Reconciliation } from "./types.ts";

const UNCATEGORIZED = "未分類";
const MAX_WARNINGS = 100;

const hash = (t: TransactionIdentity) => createHash("sha256").update(contentKey(t)).digest("hex");
const keyOf = (contentHash: string, seq: number) => `${contentHash}#${seq}`;
const looseKey = (t: Omit<TransactionIdentity, "date" | "description">) =>
  JSON.stringify([normalize(t.institution_name), normalize(t.account_name), t.amount, t.type]);

/** PostgreSQLの1文あたりのパラメータ数の上限を超えないように分ける */
async function inChunks<T>(rows: T[], run: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += 1000) await run(rows.slice(i, i + 1000));
}

async function readProtected(tx: Tx): Promise<Protected> {
  const labels = await tx
    .select({
      hash: factTransactions.contentHash,
      seq: factTransactions.seq,
      name: dimLabels.name,
    })
    .from(bridgeTransactionLabels)
    .innerJoin(factTransactions, eq(factTransactions.id, bridgeTransactionLabels.transactionId))
    .innerJoin(dimLabels, eq(dimLabels.id, bridgeTransactionLabels.labelId))
    .where(eq(bridgeTransactionLabels.status, "confirmed"));
  const confirmed = new Map<string, Set<string>>();
  for (const row of labels) {
    const key = keyOf(row.hash, row.seq);
    confirmed.set(key, (confirmed.get(key) ?? new Set()).add(row.name));
  }
  const excluded = await tx
    .select({ hash: factTransactions.contentHash, seq: factTransactions.seq })
    .from(factTransactions)
    .where(eq(factTransactions.excluded, true));
  return { confirmed, excluded: new Set(excluded.map((row) => keyOf(row.hash, row.seq))) };
}

async function replaceTransactions(tx: Tx, ingestionId: number, payload: Payload) {
  const { range, transactions } = payload;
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
      .values(
        chunk.map((t) => ({ category: t.category, subcategory: t.subcategory || UNCATEGORIZED })),
      )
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
    const contentHash = hash(t);
    const seq = (lastSeq.get(contentHash) ?? 0) + 1;
    lastSeq.set(contentHash, seq);
    return {
      ingestionId,
      contentHash,
      seq,
      date: t.date,
      accountId: accountIds.get(JSON.stringify([t.institution_name, t.account_name]))!,
      categoryId: categoryIds.get(JSON.stringify([t.category, t.subcategory || UNCATEGORIZED]))!,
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

async function replaceLabels(tx: Tx, payload: Payload, previous: Protected) {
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
  const plan = planLabels(
    payload.labels.map((l) => ({ ...l, key: keyOf(hash(l), l.seq), looseKey: looseKey(l) })),
    transactions,
    new Set(payload.label_definitions.map((d) => d.name)),
    previous,
  );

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

async function replaceSummaries(tx: Tx, ingestionId: number, payload: Payload) {
  const months = [...new Set(payload.monthly_summary.map((s) => s.month))];
  if (months.length === 0) return;
  await tx.delete(factMonthlySummaries).where(inArray(factMonthlySummaries.month, months));
  await inChunks(payload.monthly_summary, (chunk) =>
    tx.insert(factMonthlySummaries).values(chunk.map((s) => ({ ...s, ingestionId }))),
  );
}

const total = (rows: { type: string; amount: number }[], type: string) =>
  rows.filter((r) => r.type === type).reduce((sum, r) => sum + r.amount, 0);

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
  const previous = await readProtected(tx);
  await replaceTransactions(tx, ingestionId, payload);
  const plan = await replaceLabels(tx, payload, previous);
  await replaceSummaries(tx, ingestionId, payload);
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
        `${r.month} の${r.type === "expense" ? "支出" : "収入"}が、MEの月次集計とずれています（明細 ${r.detail}円、集計 ${r.summary}円）`,
    );
  const warnings = [...gaps, ...plan.warnings];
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
