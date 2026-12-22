import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { Db } from "./db/client.ts";
import {
  getAnalyses,
  getExpenses,
  getIncome,
  getLabels,
  getLabelTransactions,
  getMonths,
  getStatus,
} from "./queries.ts";

/** 画面用の読み取り専用API。型は画面側と共有する */
export const createApi = (db: Db) =>
  new Hono()
    .get("/status", async (c) => c.json(await getStatus(db, new Date())))
    .get("/months", async (c) => c.json(await getMonths(db)))
    .get("/months/:month/expenses", async (c) => {
      const month = c.req.param("month");
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
        throw new HTTPException(400, { message: "月はYYYY-MM形式で指定してください" });
      }
      return c.json(await getExpenses(db, month));
    })
    .get("/income", async (c) => c.json(await getIncome(db)))
    .get("/labels", async (c) => c.json(await getLabels(db)))
    .get("/labels/:id/transactions", async (c) => {
      const id = c.req.param("id");
      if (!/^[1-9]\d{0,14}$/.test(id)) {
        throw new HTTPException(400, { message: "ラベルのIDが不正です" });
      }
      return c.json(await getLabelTransactions(db, Number(id)));
    })
    .get("/analyses", async (c) => c.json(await getAnalyses(db)));

export type Api = ReturnType<typeof createApi>;
