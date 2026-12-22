import { hc, type InferResponseType } from "hono/client";
import { useEffect, useState } from "react";
import type { Api } from "../server/api.ts";

const client = hc<Api>("/api");

export type Status = InferResponseType<typeof client.status.$get>;
export type Months = InferResponseType<typeof client.months.$get>;
export type Income = InferResponseType<typeof client.income.$get>;
export type Labels = InferResponseType<typeof client.labels.$get>;
export type Analyses = InferResponseType<typeof client.analyses.$get>;
export type Transactions = InferResponseType<
  (typeof client.months)[":month"]["expenses"]["$get"],
  200
>;

async function read<T>(path: string): Promise<T> {
  // Accessのログインが切れるとログイン画面へ転送され、fetchでは読めない
  const response = await fetch(`/api${path}`, { redirect: "manual" });
  if (response.type === "opaqueredirect" || response.status === 401) {
    throw new Error("ログインの期限が切れました。ページを再読み込みしてください");
  }
  if (!response.ok) throw new Error(`データを読み込めませんでした（${response.status}）`);
  return (await response.json()) as T;
}

type State<T> = { path: string; data: T | null; error: string | null };

/** path が null の間は何も読み込まない */
function useApi<T>(path: string | null) {
  const [state, setState] = useState<State<T> | null>(null);
  useEffect(() => {
    if (path === null) return;
    let isCurrent = true;
    read<T>(path).then(
      (data) => isCurrent && setState({ path, data, error: null }),
      (error: unknown) =>
        isCurrent &&
        setState({
          path,
          data: null,
          error: error instanceof Error ? error.message : String(error),
        }),
    );
    return () => {
      isCurrent = false;
    };
  }, [path]);
  // 切り替え直後に、前のpathの結果を新しいものとして見せない
  return state?.path === path ? state : { data: null, error: null };
}

export const useStatus = () => useApi<Status>("/status");
export const useMonths = () => useApi<Months>("/months");
export const useExpenses = (month: string | null) =>
  useApi<Transactions>(month && `/months/${month}/expenses`);
export const useIncome = () => useApi<Income>("/income");
export const useLabels = () => useApi<Labels>("/labels");
export const useLabelTransactions = (id: number | null) =>
  useApi<Transactions>(id === null ? null : `/labels/${id}/transactions`);
export const useAnalyses = () => useApi<Analyses>("/analyses");
