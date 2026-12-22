import { DrizzleQueryError } from "drizzle-orm";

/**
 * ログに出せる形にする。クエリの失敗にはパラメータとして明細や受信した本文が
 * 入っているため、そのまま出さない
 */
export function describeError(error: unknown): string {
  if (error instanceof DrizzleQueryError) {
    const cause = error.cause as (Error & { code?: string }) | undefined;
    if (!cause) return "DBの処理に失敗しました（原因不明）";
    // 22で始まるのは値の誤りで、文言に値そのものが入る
    const message = cause.code?.startsWith("22") ? "値が不正です" : cause.message;
    const reason = `${cause.code ?? cause.name}: ${message}`;
    return `DBの処理に失敗しました（${reason}）`;
  }
  return error instanceof Error ? (error.stack ?? error.message) : String(error);
}
