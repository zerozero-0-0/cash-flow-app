import type { Payload, TransactionIdentity } from "../../shared/payload.ts";

export type LabelStatus = "auto" | "confirmed" | "needs_review";

type Identified = TransactionIdentity & {
  /** 明細の内容と連番から作ったキー */
  key: string;
  /** 口座・金額・種別が同じ明細をまとめるキー */
  looseKey: string;
};

export type StoredTransaction = Pick<Identified, "key" | "looseKey" | "date"> & { id: number };

export type IncomingEntry = Identified &
  Pick<Payload["labels"][number], "excluded" | "extra_labels">;

/** 保護を反映した台帳の1件 */
export type LedgerEntry = Identified & {
  excluded: boolean;
  labels: { name: string; status: LabelStatus }[];
};

export type LabelPlan = {
  ledger: LedgerEntry[];
  assignments: { transactionId: number; name: string; status: LabelStatus }[];
  excludedIds: number[];
  unmatched: number;
  warnings: string[];
};

const MAX_DAYS_APART = 5;
const DAY_MS = 86_400_000;
const shiftDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
/** date からちょうど days 日離れた日。0日なら当日だけ */
const datesAt = (date: string, days: number) =>
  days === 0 ? [date] : [shiftDays(date, -days), shiftDays(date, days)];
const describe = (e: TransactionIdentity) => `${e.date} ${e.description} ${e.amount}円`;

/** 受け取った指定に、前回までに確定した内容を重ねる */
function protect(
  incoming: IncomingEntry,
  previous: LedgerEntry | undefined,
  defined: Set<string>,
  warnings: string[],
): LedgerEntry {
  const { extra_labels, ...identity } = incoming;
  const confirmed = new Set(
    previous?.labels.filter((l) => l.status === "confirmed").map((l) => l.name),
  );
  const labels: LedgerEntry["labels"] = [];
  for (const { name, status } of extra_labels) {
    if (status === "removed") continue;
    if (confirmed.has(name)) {
      if (status !== "confirmed") {
        warnings.push(
          `確定済みのラベル「${name}」が ${status} に戻されたため、確定のままにしました（${describe(incoming)}）`,
        );
      }
      labels.push({ name, status: "confirmed" });
    } else {
      labels.push({ name, status: defined.has(name) ? status : "needs_review" });
    }
  }
  const mentioned = new Set(extra_labels.map((l) => l.name));
  for (const name of confirmed) {
    if (mentioned.has(name)) continue;
    warnings.push(
      `確定済みのラベル「${name}」が removed の指定なしに消えたため、残しました（${describe(incoming)}）`,
    );
    labels.push({ name, status: "confirmed" });
  }
  if (previous?.excluded && !incoming.excluded) {
    warnings.push(`除外が解除され、集計に戻りました（${describe(incoming)}）`);
  }
  return { ...identity, labels };
}

/** 台帳から丸ごと消えた指定のうち、確定した分だけを残す */
function retain(previous: LedgerEntry): LedgerEntry | null {
  const labels = previous.labels.filter((l) => l.status === "confirmed");
  return labels.length > 0 || previous.excluded ? { ...previous, labels } : null;
}

function groupByDate<T extends { date: string }>(rows: T[]) {
  const groups = Map.groupBy(rows, (row) => row.date);
  return {
    at: (date: string, days: number) => datesAt(date, days).flatMap((d) => groups.get(d) ?? []),
    remove: (row: T) =>
      groups.set(
        row.date,
        (groups.get(row.date) ?? []).filter((r) => r !== row),
      ),
  };
}

/**
 * 日付や摘要が変わった明細を、日数の近い組から決めていく。
 * どちらから見ても相手が1件に決まるものだけを組にし、迷うものは諦める。
 */
function matchMoved(entries: LedgerEntry[], transactions: StoredTransaction[]) {
  const matches = new Map<LedgerEntry, StoredTransaction>();
  const openTransactions = groupByDate(transactions);
  const openEntries = groupByDate(entries);
  let remaining = entries;
  for (let days = 0; days <= MAX_DAYS_APART && remaining.length > 0; days += 1) {
    const closedEntries = new Set<LedgerEntry>();
    const closedTransactions = new Set<StoredTransaction>();
    // 同じ日付の行は候補も同じなので、日付ごとに1回だけ調べる
    for (const [date, rows] of Map.groupBy(remaining, (e) => e.date)) {
      const candidates = openTransactions.at(date, days);
      const [candidate] = candidates;
      if (!candidate) continue;
      for (const row of rows) closedEntries.add(row);
      for (const row of candidates) closedTransactions.add(row);
      const rivals = openEntries.at(candidate.date, days);
      if (rows.length === 1 && candidates.length === 1 && rivals.length === 1) {
        matches.set(rows[0]!, candidate);
      }
    }
    for (const row of closedEntries) openEntries.remove(row);
    for (const row of closedTransactions) openTransactions.remove(row);
    remaining = remaining.filter((e) => !closedEntries.has(e));
  }
  return matches;
}

export function planLabels(
  incoming: IncomingEntry[],
  previous: LedgerEntry[],
  transactions: StoredTransaction[],
  defined: Set<string>,
): LabelPlan {
  const warnings: string[] = [];
  const byKey = new Map(transactions.map((t) => [t.key, t]));
  const incomingByKey = new Map(incoming.map((e) => [e.key, e]));
  const previousByKey = new Map(previous.map((e) => [e.key, e]));

  const current = incoming.map((e) => protect(e, previousByKey.get(e.key), defined, warnings));
  const retained = previous
    .filter((e) => !incomingByKey.has(e.key))
    .map(retain)
    .filter((e) => e !== null);

  /** 近い明細への新しい指定に、同じ内容が引き継がれているか */
  const matchedByLooseKey = Map.groupBy(
    incoming.filter((e) => byKey.has(e.key)),
    (e) => e.looseKey,
  );
  const isSuperseded = (entry: LedgerEntry) =>
    (matchedByLooseKey.get(entry.looseKey) ?? []).some((other) => {
      const days = Math.abs(Date.parse(other.date) - Date.parse(entry.date)) / DAY_MS;
      const names = new Set(other.extra_labels.map((l) => l.name));
      return (
        days <= MAX_DAYS_APART &&
        entry.labels.every((l) => names.has(l.name)) &&
        (!entry.excluded || other.excluded)
      );
    });

  const assignments: LabelPlan["assignments"] = [];
  const excludedIds: number[] = [];
  const ledger: LedgerEntry[] = [];
  const moved: LedgerEntry[] = [];
  for (const [entries, isRetained] of [
    [current, false],
    [retained, true],
  ] as const) {
    for (const entry of entries) {
      if (entry.labels.length === 0 && !entry.excluded) continue;
      const transaction = byKey.get(entry.key);
      if (!transaction && isSuperseded(entry)) {
        if (!isRetained) ledger.push(entry);
        continue;
      }
      ledger.push(entry);
      if (isRetained) {
        warnings.push(`確定済みの指定が台帳から消えたため、残しました（${describe(entry)}）`);
      }
      if (!transaction) {
        moved.push(entry);
        continue;
      }
      if (entry.excluded) excludedIds.push(transaction.id);
      for (const label of entry.labels) {
        assignments.push({ transactionId: transaction.id, ...label });
      }
    }
  }

  const matchedKeys = new Set(ledger.map((e) => e.key));
  const free = Map.groupBy(
    transactions.filter((t) => !matchedKeys.has(t.key) && !incomingByKey.has(t.key)),
    (t) => t.looseKey,
  );
  let unmatched = 0;
  for (const [looseKey, entries] of Map.groupBy(moved, (e) => e.looseKey)) {
    const matches = matchMoved(entries, free.get(looseKey) ?? []);
    for (const entry of entries) {
      const match = matches.get(entry);
      if (!match) {
        unmatched += 1;
        warnings.push(`台帳の明細が見つかりません（${describe(entry)}）`);
        continue;
      }
      for (const { name } of entry.labels) {
        assignments.push({ transactionId: match.id, name, status: "needs_review" });
      }
      // 推測で金額を集計から外すと気づきにくいため、除外は引き継がない
      const note = entry.excluded ? "。除外の指定は引き継いでいません" : "";
      warnings.push(
        `台帳の明細と一致しないため、近い明細（${match.date}）に要確認で付けました${note}（${describe(entry)}）`,
      );
    }
  }

  const names = new Set(assignments.map((a) => a.name));
  for (const name of names) {
    if (!defined.has(name)) warnings.push(`ラベル「${name}」が label_definitions にありません`);
  }
  return { ledger, assignments, excludedIds, unmatched, warnings };
}
