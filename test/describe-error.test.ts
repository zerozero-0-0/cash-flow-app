import { expect, it } from "vitest";
import { describeError } from "../src/server/describe-error.ts";

it("文言を出さずに、種類と起きた場所を返す", () => {
  const cause = Object.assign(new TypeError("架空食堂\n    at 架空食堂 1800円"), {
    code: "23514",
    constraint: "amount_check",
  });
  const description = describeError(new Error("架空食堂", { cause }));
  expect(description).toMatch(/^TypeError 23514 amount_check\n/);
  expect(description).toContain("describe-error.test.ts");
  expect(description).not.toContain("架空食堂");
});

it("Errorでないものが投げられても、中身を出さない", () => {
  expect(describeError("架空食堂")).toBe("不明なエラー");
});
