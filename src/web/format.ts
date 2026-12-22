const yenFormat = new Intl.NumberFormat("ja-JP");
const compactFormat = new Intl.NumberFormat("ja-JP", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const dateTimeFormat = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export const yen = (amount: number) => `${yenFormat.format(amount)}円`;
export const signedYen = (amount: number) => `${amount > 0 ? "+" : ""}${yen(amount)}`;
export const compactYen = (amount: number) => compactFormat.format(amount);
export const percent = (part: number, whole: number) =>
  whole > 0 && part >= 0 ? `${((part / whole) * 100).toFixed(1)}%` : "–";
export const dateTime = (iso: string) => dateTimeFormat.format(new Date(iso));
export const shortDate = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;
export const longDate = (date: string) => `${date.slice(0, 4)}/${shortDate(date)}`;
export const monthName = (month: string) => `${month.slice(0, 4)}年${Number(month.slice(5))}月`;
/** 軸の目盛り用。1月にだけ年を付ける */
export const monthTick = (month: string) =>
  month.endsWith("-01") ? `1月\n${month.slice(0, 4)}` : `${Number(month.slice(5))}月`;
