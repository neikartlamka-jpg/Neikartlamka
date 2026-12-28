import { sql } from "drizzle-orm";
import type { Db } from "../db";

/**
 * How long a "did we already do this?" key is kept (phase3plan.md section 3, Idempotency): a person's request keys
 * (`idempotent()`, scope:user:key) for 24 hours, so a retry within a day returns the first answer; the system's own
 * once-only markers (e.g. `notify:admin.sale:<order>`, sale-digest hours) for 7 days, well past any webhook retry.
 */
export const REQUEST_KEY_HOURS = 24;
export const SYSTEM_KEY_DAYS = 7;
const BATCH = 5_000;

/** Deletes expired idempotency keys, a batch at a time so the minute job never holds locks for long. */
export async function purgeIdempotencyKeys(db: Db): Promise<number> {
  const r = await db.execute(sql`
    delete from idempotency_keys where key in (
      select key from idempotency_keys
      where (user_id is not null and created_at < now() - make_interval(hours => ${REQUEST_KEY_HOURS}))
         or (user_id is null and created_at < now() - make_interval(days => ${SYSTEM_KEY_DAYS}))
      limit ${BATCH})`);
  return r.rowCount ?? 0;
}
