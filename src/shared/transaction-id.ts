import { createHash } from "node:crypto";

type TransactionContent = {
  date: string;
  institution_name: string;
  account_name: string;
  description: string;
  amount: number;
  type: string;
};

/** このアプリ専用の名前空間。変えると全明細のidが変わる */
const NAMESPACE = "c0a5ad83-62f6-4d1e-9a0b-7f2b8d4e1c35";

export function uuidV5(namespace: string, name: string): string {
  const bytes = createHash("sha1")
    .update(Buffer.from(namespace.replaceAll("-", ""), "hex"))
    .update(name)
    .digest()
    .subarray(0, 16);
  // UUIDの規格で決まっている、版（5）と種類を表すビット
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return bytes.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
}

/** 明細のidを、渡された順に計算する。作り方は docs/export-format.md */
export function transactionIds(transactions: TransactionContent[]): string[] {
  const counts = new Map<string, number>();
  return transactions.map((row) => {
    const content = [
      row.date,
      row.institution_name,
      row.account_name,
      row.description,
      row.amount,
      row.type,
    ];
    const key = JSON.stringify(content);
    const occurrence = (counts.get(key) ?? 0) + 1;
    counts.set(key, occurrence);
    return uuidV5(NAMESPACE, JSON.stringify([...content, occurrence]));
  });
}
