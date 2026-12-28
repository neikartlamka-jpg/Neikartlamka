import { sql } from "drizzle-orm";
import { expressConfigFrom, type ExpressConfig } from "@toumun/domain";
import type { Db, Tx } from "../db";

/** The settings row that holds the one-hour delivery rules (phase2plan.md 4.11, 4.15; admin.delivery.expressSettings). */
export const EXPRESS_SETTINGS_KEY = "express";

/** The admin's one-hour delivery settings, with the Phase 1 defaults for anything not set. */
export async function getExpressConfig(db: Db | Tx): Promise<ExpressConfig> {
  const r = await db.execute<{ value: unknown }>(sql`select value from settings where key = ${EXPRESS_SETTINGS_KEY}`);
  return expressConfigFrom(r.rows[0]?.value);
}

/** SQL for "minutes the shop has to accept a 1-hour order", read from the settings row (default 5). */
export const expressAcceptMinutesSql = sql`coalesce((select (value->>'acceptMinutes')::int from settings where key = ${EXPRESS_SETTINGS_KEY}), 5)`;
/** SQL for the grace minutes after the accept deadline before an unanswered 1-hour order is cancelled (default 10). */
export const expressCancelGraceSql = sql`coalesce((select (value->>'cancelGraceMinutes')::int from settings where key = ${EXPRESS_SETTINGS_KEY}), 10)`;
