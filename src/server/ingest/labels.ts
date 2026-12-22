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
 * 日付の近い組から、相手を決めていく。
 * どちらから見ても相手が1件に決まるものだけを組にし、迷うものは諦める。
 */
function matchByDate<E extends { date: string }, T extends { date: string }>(
  entries: E[],
  targets: T[],
) {
  const matches = new Map<E, T>();
  const openTargets = groupByDate(targets);
  const openEntries = groupByDate(entries);
  let remaining = entries;
  for (let days = 0; days <= MAX_DAYS_APART && remaining.length > 0; days += 1) {
    const closedEntries = new Set<E>();
    const closedTargets = new Set<T>();
    // 同じ日付の行は候補も同じなので、日付ごとに1回だけ調べる
    for (const [date, rows] of Map.groupBy(remaining, (e) => e.date)) {
      const candidates = openTargets.at(date, days);
      const [candidate] = candidates;
      if (!candidate) continue;
      for (const row of rows) closedEntries.add(row);
      for (const row of candidates) closedTargets.add(row);
      const rivals = openEntries.at(candidate.date, days);
      if (rows.length === 1 && candidates.length === 1 && rivals.length === 1) {
        matches.set(rows[0]!, candidate);
      }
    }
    for (const row of closedEntries) openEntries.remove(row);
    for (const row of closedTargets) openTargets.remove(row);
    remaining = remaining.filter((e) => !closedEntries.has(e));
  }
  return matches;
}

/**
 * 台帳の行が新しい日付や摘要に書き換えられたものを探す。
 * 今回初めて現れた行に、確定した内容がすべて移っているときだけ認める
 */
function findRekeyed(lost: LedgerEntry[], added: LedgerEntry[]) {
  const addedByLooseKey = Map.groupBy(added, (e) => e.looseKey);
  const rekeyed = new Map<LedgerEntry, LedgerEntry>();
  for (const [looseKey, entries] of Map.groupBy(lost, (e) => e.looseKey)) {
    for (const [from, to] of matchByDate(entries, addedByLooseKey.get(looseKey) ?? [])) {
      const confirmed = new Set(
        to.labels.filter((l) => l.status === "confirmed").map((l) => l.name),
      );
      const isComplete =
        from.labels.every((l) => confirmed.has(l.name)) && (!from.excluded || to.excluded);
      if (isComplete) rekeyed.set(from, to);
    }
  }
  return rekeyed;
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

  const rekeyed = findRekeyed(
    retained.filter((e) => !byKey.has(e.key)),
    current.filter((e) => byKey.has(e.key) && !previousByKey.has(e.key)),
  );
  for (const [from, to] of rekeyed) {
    warnings.push(`確定済みの指定を引き継ぎました（${describe(from)} → ${describe(to)}）`);
  }

  const assignments: LabelPlan["assignments"] = [];
  const excludedIds: number[] = [];
  const ledger: LedgerEntry[] = [];
  const moved: LedgerEntry[] = [];
  for (const entry of [...current, ...retained.filter((e) => !rekeyed.has(e))]) {
    if (entry.labels.length === 0 && !entry.excluded) continue;
    ledger.push(entry);
    if (!incomingByKey.has(entry.key)) {
      warnings.push(`確定済みの指定が台帳から消えたため、残しました（${describe(entry)}）`);
    }
    const transaction = byKey.get(entry.key);
    if (!transaction) {
      moved.push(entry);
      continue;
    }
    if (entry.excluded) excludedIds.push(transaction.id);
    for (const label of entry.labels) {
      assignments.push({ transactionId: transaction.id, ...label });
    }
  }

  const ledgerKeys = new Set(ledger.map((e) => e.key));
  const free = Map.groupBy(
    transactions.filter((t) => !ledgerKeys.has(t.key) && !incomingByKey.has(t.key)),
    (t) => t.looseKey,
  );
  const removals = Map.groupBy(
    incoming.flatMap(({ looseKey, date, extra_labels }) =>
      extra_labels
        .filter((l) => l.status === "removed")
        .map(({ name }) => ({ key: JSON.stringify([looseKey, name]), date })),
    ),
    (removal) => removal.key,
  );
  /** 利用者が近くの明細から外したラベルを、別の明細に付け直さない */
  const isRemovedNearby = (entry: LedgerEntry, name: string) =>
    (removals.get(JSON.stringify([entry.looseKey, name])) ?? []).some(
      ({ date }) => Math.abs(Date.parse(date) - Date.parse(entry.date)) <= MAX_DAYS_APART * DAY_MS,
    );

  // 台帳は毎回全件届くため、古い行の分がたまる。件数の上限で大事な警告を隠さないよう最後に並べる
  const unmatched: string[] = [];
  for (const [looseKey, entries] of Map.groupBy(moved, (e) => e.looseKey)) {
    const matches = matchByDate(entries, free.get(looseKey) ?? []);
    for (const entry of entries) {
      const match = matches.get(entry);
      const names = entry.labels.map((l) => l.name).filter((name) => !isRemovedNearby(entry, name));
      if (!match || (names.length === 0 && !entry.excluded)) {
        unmatched.push(`台帳の明細が見つかりません（${describe(entry)}）`);
        continue;
      }
      for (const name of names) {
        assignments.push({ transactionId: match.id, name, status: "needs_review" });
      }
      // 推測で金額を集計から外すと気づきにくいため、除外は引き継がない
      const note = entry.excluded ? "。除外の指定は引き継いでいません" : "";
      warnings.push(
        `台帳の明細と一致しないため、近い明細（${match.date}）に要確認で付けました${note}（${describe(entry)}）`,
      );
    }
  }

  for (const name of new Set(assignments.map((a) => a.name))) {
    if (!defined.has(name)) warnings.push(`ラベル「${name}」が label_definitions にありません`);
  }
  return {
    ledger,
    assignments,
    excludedIds,
    unmatched: unmatched.length,
    warnings: [...warnings, ...unmatched],
  };
}
