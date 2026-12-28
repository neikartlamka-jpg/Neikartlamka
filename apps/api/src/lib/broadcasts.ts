import { sql, type SQL } from "drizzle-orm";
import type { BroadcastSegment } from "@toumun/contracts";
import { inQuietHours, quietHoursEnd } from "@toumun/domain";
import { formatINR } from "@toumun/utils/money";
import type { Db, Tx } from "../db";
import { saleAlertPeople } from "./notify";

/**
 * Broadcasts (phase2plan.md 4.13): a push / in-app message to a segment of customers, sent by the worker.
 *
 * Who gets one: customers who agreed to offers and updates (the `marketing` consent, not withdrawn — withdrawing is
 * the opt-out), not blocked, not staff test accounts (users.is_test_user), in the chosen localities and order window.
 * Push only reaches people with the customer app; in-app reaches everyone in the segment.
 *
 * Rate limits: at most BROADCASTS_PER_DAY a day (IST), one broadcast per person per PER_PERSON_HOURS, and
 * PER_RUN people handed to the sender per minute (the job runs every minute until the list is done). Push copies
 * wait for the end of quiet hours (22:00–08:00 IST).
 */

type Exec = Db | Tx;

export const BROADCASTS_PER_DAY = 3;
export const PER_PERSON_HOURS = 24;
export const PER_RUN = 2_000;
export const BROADCAST_CODE = "broadcast";

const CUSTOMER_APP = "customer";

/** Customers in a segment who may receive a broadcast at all (before the per-person window). */
export function segmentWhere(seg: BroadcastSegment): SQL {
  const localities = seg.localities ?? [];
  return sql`(',' || u.role || ',') like '%,customer,%' and not u.banned and not u.is_test_user
    and exists (select 1 from consents c where c.user_id = u.id and c.purpose = 'marketing' and c.withdrawn_at is null)
    ${localities.length ? sql`and exists (select 1 from addresses a where a.user_id = u.id and a.locality = any(${`{${localities.map((l) => `"${l.replace(/["\\]/g, "")}"`).join(",")}}`}::text[]))` : sql``}
    ${seg.lastOrderWithinDays ? sql`and exists (select 1 from orders o where o.user_id = u.id and o.placed_at > now() - make_interval(days => ${seg.lastOrderWithinDays}))` : sql``}
    ${seg.noOrderForDays ? sql`and not exists (select 1 from orders o where o.user_id = u.id and o.placed_at > now() - make_interval(days => ${seg.noOrderForDays}))` : sql``}`;
}

const hasApp = sql`exists (select 1 from devices d where d.user_id = u.id and d.app = ${CUSTOMER_APP})`;

/** Got another broadcast within the per-person window. */
const recentlyMessaged = (excludeId: string | null) => sql`exists (
  select 1 from notifications n where n.user_id = u.id and n.template_code = ${BROADCAST_CODE}
    and n.created_at > now() - make_interval(hours => ${PER_PERSON_HOURS})
    ${excludeId ? sql`and n.meta->>'broadcastId' <> ${excludeId}` : sql``})`;

/** How many a segment reaches now, how many of them have the app, and how many the per-person limit holds back. */
export async function audienceOf(
  db: Exec,
  seg: BroadcastSegment,
  channels: string[] = ["push", "inapp"],
) {
  const reachable = channels.includes("inapp") ? sql`true` : hasApp;
  const r = await db.execute<{ total: number; app: number; held: number }>(sql`
    select count(*) filter (where not ${recentlyMessaged(null)})::int as total,
      count(*) filter (where not ${recentlyMessaged(null)} and ${hasApp})::int as app,
      count(*) filter (where ${recentlyMessaged(null)})::int as held
    from users u where ${segmentWhere(seg)} and ${reachable}`);
  const x = r.rows[0] ?? { total: 0, app: 0, held: 0 };
  return { count: x.total, withApp: x.app, heldBack: x.held };
}

/** Broadcasts sent, sending or scheduled on the IST day of `at`. */
export async function broadcastsOnDay(db: Exec, at: Date, excludeId?: string): Promise<number> {
  const r = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from broadcasts
    where status in ('scheduled', 'sending', 'sent')
      and (coalesce(scheduled_at, created_at) at time zone 'Asia/Kolkata')::date = (${at.toISOString()}::timestamptz at time zone 'Asia/Kolkata')::date
      ${excludeId ? sql`and id <> ${excludeId}` : sql``}`);
  return r.rows[0]?.n ?? 0;
}

/**
 * Worker job: hands due broadcasts to the sender, PER_RUN people per broadcast per run. Each person gets one in-app
 * row and / or one push row (meta.broadcastId), so a person is never messaged twice by the same broadcast even if
 * the job overlaps. A broadcast is "sent" once nobody is left.
 */
export async function runBroadcasts(db: Db, now = new Date()): Promise<number> {
  let handed = 0;
  const due = await db.execute<{ id: string }>(sql`
    select id from broadcasts where status in ('scheduled', 'sending') and coalesce(scheduled_at, created_at) <= ${now.toISOString()}::timestamptz
    order by scheduled_at nulls first limit 5`);
  for (const { id } of due.rows) {
    handed += await db.transaction(async (tx) => {
      const b = await tx.execute<{
        id: string;
        title: string;
        body: string;
        href: string | null;
        channels: string[];
        segment: Partial<BroadcastSegment> | null;
        status: string;
      }>(
        sql`select id, title, body, href, channels, segment, status from broadcasts where id = ${id} and status in ('scheduled', 'sending') for update skip locked`,
      );
      const row = b.rows[0];
      if (!row) return 0;
      const seg: BroadcastSegment = {
        localities: row.segment?.localities ?? [],
        lastOrderWithinDays: row.segment?.lastOrderWithinDays ?? null,
        noOrderForDays: row.segment?.noOrderForDays ?? null,
      };
      const inapp = row.channels.includes("inapp");
      const push = row.channels.includes("push");
      const pushAfter = inQuietHours(now) ? quietHoursEnd(now).toISOString() : null;
      const meta = JSON.stringify({ broadcastId: row.id });
      const picked = await tx.execute<{ id: string; app: boolean }>(sql`
        select u.id, ${hasApp} as app from users u
        where ${segmentWhere(seg)} and ${inapp ? sql`true` : hasApp}
          and not exists (select 1 from notifications n where n.user_id = u.id and n.template_code = ${BROADCAST_CODE} and n.meta->>'broadcastId' = ${row.id})
          and not ${recentlyMessaged(row.id)}
        order by u.id limit ${PER_RUN}`);
      const ids = picked.rows.map((p) => p.id);
      const withApp = picked.rows.filter((p) => p.app).map((p) => p.id);
      const arr = (xs: string[]) => `{${xs.join(",")}}`;
      if (inapp && ids.length)
        await tx.execute(sql`
          insert into notifications (user_id, channel, template_code, title, body, href, status, meta)
          select x, 'inapp', ${BROADCAST_CODE}, ${row.title}, ${row.body}, ${row.href}, 'sent', ${meta}::jsonb from unnest(${arr(ids)}::uuid[]) x`);
      if (push && withApp.length)
        await tx.execute(sql`
          insert into notifications (user_id, channel, template_code, title, body, href, status, send_after, meta)
          select x, 'push', ${BROADCAST_CODE}, ${row.title}, ${row.body}, ${row.href}, 'queued', ${pushAfter}::timestamptz, ${meta}::jsonb
          from unnest(${arr(withApp)}::uuid[]) x`);
      const done = ids.length < PER_RUN;
      await tx.execute(sql`
        update broadcasts set status = ${done ? "sent" : "sending"}, started_at = coalesce(started_at, ${now.toISOString()}::timestamptz),
          finished_at = ${done ? now.toISOString() : null}::timestamptz, recipient_count = recipient_count + ${ids.length}, updated_at = now()
        where id = ${row.id}`);
      return ids.length;
    });
  }
  return handed;
}

/**
 * Worker job: the hourly sale digest for people on the sale-alert list who chose "hourly" email. Covers the
 * previous full hour (IST) of sale alerts, once per person per hour (claimed in idempotency_keys); nothing is sent
 * for an hour without sales.
 */
export async function sendSaleDigests(db: Db, now = new Date()): Promise<number> {
  const people = (await saleAlertPeople(db)).filter(
    (p) =>
      p.email === "hourly" &&
      p.address &&
      !p.address.endsWith(".invalid") &&
      !p.address.includes("@phone."),
  );
  if (!people.length) return 0;
  const w = await db.execute<{ start: Date; end: Date; label: string }>(sql`
    with h as (select date_trunc('hour', ${now.toISOString()}::timestamptz at time zone 'Asia/Kolkata') as e)
    select (h.e - interval '1 hour') at time zone 'Asia/Kolkata' as start, h.e at time zone 'Asia/Kolkata' as end,
      to_char(h.e - interval '1 hour', 'FMHH12 am') || '–' || to_char(h.e, 'FMHH12 am') as label from h`);
  const win = w.rows[0]!;
  const sales = await db.execute<{ order_no: string; total_paise: string }>(sql`
    select o.order_no, o.total_paise from idempotency_keys k join orders o on k.key = 'notify:admin.sale:' || o.id::text
    where k.key like 'notify:admin.sale:%' and k.created_at >= ${new Date(win.start).toISOString()}::timestamptz
      and k.created_at < ${new Date(win.end).toISOString()}::timestamptz
    order by k.created_at`);
  if (!sales.rows.length) return 0;
  const total = sales.rows.reduce((n, s) => n + Number(s.total_paise), 0);
  const n = sales.rows.length;
  const lines = sales.rows
    .slice(0, 20)
    .map((s) => `${s.order_no} · ${formatINR(Number(s.total_paise))}`);
  const more = n > 20 ? `\nand ${n - 20} more.` : "";
  const title = `Sales ${win.label}: ${n} ${n === 1 ? "order" : "orders"}, ${formatINR(total)}`;
  const body = `${n} ${n === 1 ? "order was" : "orders were"} placed between ${win.label}, ${formatINR(total)} in all.\n\n${lines.join("\n")}${more}`;
  let queued = 0;
  for (const p of people) {
    const key = `notify:admin.sale_digest:${p.user_id}:${new Date(win.start).toISOString()}`;
    const claimed = await db.execute(sql`
      insert into idempotency_keys (key, request_hash) values (${key}, 'admin.sale_digest') on conflict (key) do nothing returning key`);
    if (!claimed.rows[0]) continue;
    await db.execute(sql`
      insert into notifications (user_id, channel, template_code, title, body, href, status)
      values (${p.user_id}, 'email', 'admin.sale_digest', ${title}, ${body}, '/sales', 'queued')`);
    queued++;
  }
  return queued;
}
