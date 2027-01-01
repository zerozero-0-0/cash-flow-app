import { expect, it } from "vitest";
import { transactionIds, uuidV5 } from "../src/shared/transaction-id.ts";
import { transaction } from "./helpers/payload.ts";

it("UUID v5の規格どおりに計算する", () => {
  // RFC 9562の例
  expect(uuidV5("6ba7b810-9dad-11d1-80b4-00c04fd430c8", "www.example.com")).toBe(
    "2ed6657d-e927-568b-95e1-2665a8aea6a2",
  );
});

it("作り方を変えていない", () => {
  // この値が変わると、保存済みの明細とMuseの台帳のつながりが切れる
  expect(transactionIds([transaction()])).toEqual(["7a44eb65-3a59-54ea-ba03-54e2c8a24522"]);
});

it("内容が同じ明細は、何件目かで違うidになる", () => {
  const [first, second] = transactionIds([transaction(), transaction()]);
  expect(first).not.toBe(second);
});

it("間にほかの明細が増えても、idは変わらない", () => {
  const other = transaction({ description: "架空書店" });
  const before = transactionIds([transaction(), transaction()]);
  const after = transactionIds([other, transaction(), other, transaction()]);
  expect([after[1], after[3]]).toEqual(before);
});

it("カテゴリが変わっても、idは変わらない", () => {
  expect(transactionIds([transaction({ category: "交際費" })])).toEqual(
    transactionIds([transaction()]),
  );
});

it.each([
  { date: "2026-12-11" },
  { institution_name: "あおぞら銀行" },
  { account_name: "定期" },
  { description: "架空書店" },
  { amount: 1801 },
  { type: "income" as const },
])("%oが違えば、違うidになる", (values) => {
  expect(transactionIds([transaction(values)])).not.toEqual(transactionIds([transaction()]));
});
