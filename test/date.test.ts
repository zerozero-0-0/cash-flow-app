import { describe, expect, it } from "vitest";
import { addMonths, lastDayOf, monthsBetween, toJstDate } from "../src/shared/date.ts";

describe("日付の計算", () => {
  it("UTCではまだ前日でも、日本時間の日付を返す", () => {
    expect(toJstDate(new Date("2026-12-31T15:00:00Z"))).toBe("2027-01-01");
    expect(toJstDate(new Date("2026-12-31T14:59:59Z"))).toBe("2026-12-31");
  });

  it("年をまたいで月をずらす", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(addMonths("2026-12", -24)).toBe("2024-12");
  });

  it("うるう年の月末を返す", () => {
    expect(lastDayOf("2028-02")).toBe("2028-02-29");
    expect(lastDayOf("2026-02")).toBe("2026-02-28");
  });

  it("両端を含む月の一覧を返す", () => {
    expect(monthsBetween("2026-11-30", "2027-01-01")).toEqual(["2026-11", "2026-12", "2027-01"]);
  });
});
