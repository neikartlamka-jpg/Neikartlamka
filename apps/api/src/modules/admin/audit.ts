import { sql } from "drizzle-orm";
import type { AdminAuditEntry } from "@toumun/contracts";
import type { Db, Tx } from "../../db";
import { maskPii } from "../../lib/pii";

type Exec = Db | Tx;

export interface AdminActor {
  user: { id: string };
  adminRole: string;
  ip: string | null;
  requestId: string;
}

/**
 * One line in the append-only audit trail for every admin decision (who, what, why). Personal data in before/after
 * (phones, emails, PAN, account numbers, address lines…) is masked before it is written (lib/pii.ts). The row is
 * numbered and hash-chained by the database (migration 0016), whoever inserts it.
 */
export async function audit(
  db: Exec,
  actor: AdminActor,
  e: {
    action: string;
    entityType: string;
    entityId: string;
    before?: unknown;
    after?: unknown;
    reason?: string | null;
  },
) {
  await db.execute(sql`
    insert into audit_logs (actor_id, actor_role, action, entity_type, entity_id, before, after, reason, ip, request_id)
    values (${actor.user.id}, ${actor.adminRole}, ${e.action}, ${e.entityType}, ${e.entityId},
      ${e.before === undefined ? null : JSON.stringify(maskPii(e.before))}::jsonb, ${e.after === undefined ? null : JSON.stringify(maskPii(e.after))}::jsonb,
      ${e.reason ?? null}, ${actor.ip}, ${actor.requestId})`);
}

export async function history(
  db: Exec,
  entityType: string,
  entityId: string,
  /** Newest first, at most this many. */
  limit = 30,
): Promise<AdminAuditEntry[]> {
  const r = await db.execute<{
    id: string;
    action: string;
    actor_name: string | null;
    reason: string | null;
    created_at: Date;
  }>(sql`
    select a.id, a.action, u.name as actor_name, a.reason, a.created_at from audit_logs a left join users u on u.id = a.actor_id
    where a.entity_type = ${entityType} and a.entity_id = ${entityId} order by a.created_at desc limit ${Math.min(Math.max(1, limit), 200)}`);
  return r.rows.map((x) => ({
    id: x.id,
    action: x.action,
    actorName: x.actor_name,
    reason: x.reason,
    createdAt: iso(x.created_at),
  }));
}

/**
 * Tells a shop's owner about an admin decision (phase1plan.md 9.6: product approved or rejected, application
 * decision, offer decision, order moves): an in-app row now, plus email and app-push copies queued for the worker
 * after commit. `templateCode` picks the SMS template when `sms` is on (application decisions only).
 */
export async function tellSeller(
  db: Exec,
  sellerId: string,
  title: string,
  body: string,
  href: string | null = null,
  opts: { templateCode?: string; sms?: boolean } = {},
) {
  const code = opts.templateCode ?? "seller.admin_decision";
  await db.execute(sql`
    insert into notifications (user_id, channel, template_code, title, body, href, status)
    select owner_user_id, 'inapp', 'admin.decision', ${title}, ${body}, ${href}, 'sent' from sellers where id = ${sellerId}`);
  await db.execute(sql`
    insert into notifications (user_id, channel, template_code, title, body, href, status)
    select se.owner_user_id, c.channel, ${code}, ${title}, ${body}, ${href}, 'queued'
    from sellers se join users u on u.id = se.owner_user_id
    cross join (values ('email'), ('push'), ('sms')) c(channel)
    where se.id = ${sellerId} and (
      (c.channel = 'email' and u.email not like '%.invalid' and u.email not like '%.local')
      or (c.channel = 'push' and exists (select 1 from devices d where d.user_id = u.id and d.app = 'seller'))
      or (c.channel = 'sms' and ${opts.sms ?? false} and u.phone_number is not null))`);
}

export const iso = (d: Date | string) => new Date(d).toISOString();
export const isoOrNull = (d: Date | string | null) =>
  d === null ? null : new Date(d).toISOString();
export const num = (v: string | number | null | undefined) => Number(v ?? 0);
