/**
 * エラーをログに出せる形にする。
 * DBのエラーの文言には店名や金額が入るため、文言は出さず、種類と起きた場所だけを残す
 */
export function describeError(error: unknown): string {
  // Drizzleのエラーは、causeにPostgreSQLのエラーを持つ
  const source = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  if (!(source instanceof Error)) return "不明なエラー";

  const { name, message, stack = "" } = source;
  const { code, constraint } = source as { code?: string; constraint?: string };
  // stackは文言の後に、起きた場所が続く
  const messageStart = stack.indexOf(message);
  const locations = messageStart < 0 ? "" : stack.slice(messageStart + message.length);
  return [name, code, constraint].filter(Boolean).join(" ") + locations;
}
