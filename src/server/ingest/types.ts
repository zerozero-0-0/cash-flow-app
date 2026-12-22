export type Reconciliation = {
  month: string;
  type: "expense" | "income";
  detail: number;
  summary: number;
};

/** 受信ごとに ingestions.result へ残し、Museにも返す */
export type IngestResult = {
  status: "accepted" | "held" | "rejected";
  /** 拒否した理由 */
  errors: string[];
  /** 保留した理由 */
  holds: string[];
  warnings: string[];
  counts: {
    transactions: number;
    labels: number;
    needs_review: number;
    unmatched_labels: number;
  } | null;
  /** 明細の合計とMEの月次集計の比較 */
  reconciliation: Reconciliation[];
};

export type IngestResponse = IngestResult & { ingestion_id: number; duplicate: boolean };

export function emptyResult(status: IngestResult["status"]): IngestResult {
  return { status, errors: [], holds: [], warnings: [], counts: null, reconciliation: [] };
}
