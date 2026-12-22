import type { Payload } from "../../shared/payload.ts";

export type LabelStatus = "auto" | "confirmed" | "needs_review";

export type StoredTransaction = {
  id: number;
  /** 明細の内容と連番から作ったキー */
  key: string;
  /** 口座・金額・種別が同じ明細をまとめるキー */
  looseKey: string;
  date: string;
};

type LedgerEntry = Payload["labels"][number] & { key: string; looseKey: string };

/** 取り込み前の状態。確定済みの指定が理由なく消えるのを防ぐために使う */
export type Protected = { confirmed: Map<string, Set<string>>; excluded: Set<string> };

export type LabelPlan = {
  assignments: { transactionId: number; name: string; status: LabelStatus }[];
  excludedIds: number[];
  unmatched: number;
  warnings: string[];
};

const MAX_DAYS_APART = 5;
const DAY_MS = 86_400_000;
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS;
const describe = (e: LedgerEntry) => `${e.date} ${e.description} ${e.amount}円`;

/** 日付や摘要が変わった明細を探す。最も近いものが1件に決まらなければ諦める */
function findMoved(entry: LedgerEntry, candidates: StoredTransaction[]) {
  const sorted = candidates
    .map((t) => ({ t, days: daysApart(t.date, entry.date) }))
    .filter(({ days }) => days <= MAX_DAYS_APART)
    .toSorted((a, b) => a.days - b.days);
  const [first, second] = sorted;
  if (!first || (second && second.days === first.days)) return null;
  return first.t;
}

export function planLabels(
  entries: LedgerEntry[],
  transactions: StoredTransaction[],
  defined: Set<string>,
  previous: Protected,
): LabelPlan {
  const byKey = new Map(transactions.map((t) => [t.key, t]));
  const assignments = new Map<number, Map<string, LabelStatus>>();
  const excludedIds = new Set<number>();
  const warnings: string[] = [];
  let unmatched = 0;

  const assign = (transactionId: number, name: string, status: LabelStatus) => {
    const labels = assignments.get(transactionId) ?? new Map<string, LabelStatus>();
    labels.set(name, status);
    assignments.set(transactionId, labels);
  };

  const exact = new Map<string, LedgerEntry>();
  const moved: LedgerEntry[] = [];
  for (const entry of entries) {
    if (byKey.has(entry.key)) exact.set(entry.key, entry);
    else if (entry.excluded || entry.extra_labels.some((l) => l.status !== "removed")) {
      moved.push(entry);
    }
  }

  const undefinedNames = new Set<string>();
  for (const transaction of transactions) {
    const entry = exact.get(transaction.key);
    const confirmed = previous.confirmed.get(transaction.key) ?? new Set<string>();

    for (const { name, status } of entry?.extra_labels ?? []) {
      if (status === "removed") continue;
      if (!defined.has(name)) {
        undefinedNames.add(name);
        assign(transaction.id, name, "needs_review");
      } else if (confirmed.has(name) && status !== "confirmed") {
        warnings.push(
          `確定済みのラベル「${name}」が ${status} に戻されたため、確定のままにしました（${describe(entry!)}）`,
        );
        assign(transaction.id, name, "confirmed");
      } else {
        assign(transaction.id, name, status);
      }
    }

    const mentioned = new Set(entry?.extra_labels.map((l) => l.name));
    for (const name of confirmed) {
      if (mentioned.has(name)) continue;
      warnings.push(
        `確定済みのラベル「${name}」が removed の指定なしに消えたため、残しました（${transaction.date} の明細）`,
      );
      assign(transaction.id, name, "confirmed");
    }

    if (entry ? entry.excluded : previous.excluded.has(transaction.key)) {
      excludedIds.add(transaction.id);
      if (!entry) {
        warnings.push(`除外の指定が台帳から消えたため、残しました（${transaction.date} の明細）`);
      }
    }
  }
  for (const name of undefinedNames) {
    warnings.push(`ラベル「${name}」は label_definitions にないため、要確認にしました`);
  }

  const free = Map.groupBy(
    transactions.filter((t) => !exact.has(t.key)),
    (t) => t.looseKey,
  );
  const taken = new Set<number>();
  for (const entry of moved) {
    const candidates = (free.get(entry.looseKey) ?? []).filter((t) => !taken.has(t.id));
    const match = findMoved(entry, candidates);
    if (!match) {
      unmatched += 1;
      warnings.push(`台帳の明細が見つかりません（${describe(entry)}）`);
      continue;
    }
    taken.add(match.id);
    for (const { name, status } of entry.extra_labels) {
      if (status === "removed" || assignments.get(match.id)?.has(name)) continue;
      assign(match.id, name, "needs_review");
    }
    warnings.push(
      `台帳の明細と一致しないため、近い明細（${match.date}）に要確認で付けました（${describe(entry)}）`,
    );
    // 推測で金額を集計から外すと気づきにくいため、除外は引き継がない
    if (entry.excluded) warnings.push(`除外の指定は引き継いでいません（${describe(entry)}）`);
  }

  return {
    assignments: [...assignments].flatMap(([transactionId, labels]) =>
      [...labels].map(([name, status]) => ({ transactionId, name, status })),
    ),
    excludedIds: [...excludedIds],
    unmatched,
    warnings,
  };
}
