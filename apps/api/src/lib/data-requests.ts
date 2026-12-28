import { sql } from "drizzle-orm";
import { DATA_REQUEST_DUE_DAYS, type DataRequestKind } from "@toumun/contracts";
import type { Db, Tx } from "../db";

/**
 * Opens a DPDP data request (export, correction, deletion) due in 30 days, or returns the open one of the same kind.
 * Used by the admin form (admin.dataRequests.create) and the customer's own "Delete my account".
 */
export async function openDataRequest(
  db: Db | Tx,
  r: { userId: string; kind: DataRequestKind; source: string; details: string | null },
): Promise<string> {
  const open = await db.execute<{ id: string }>(sql`
    select id from data_requests where user_id = ${r.userId} and kind = ${r.kind} and status in ('open','in_progress') limit 1`);
  if (open.rows[0]) return open.rows[0].id;
  const ins = await db.execute<{ id: string }>(sql`
    insert into data_requests (user_id, kind, source, details, due_at)
    values (${r.userId}, ${r.kind}, ${r.source}, ${r.details}, now() + make_interval(days => ${DATA_REQUEST_DUE_DAYS}))
    returning id`);
  return ins.rows[0]!.id;
}
