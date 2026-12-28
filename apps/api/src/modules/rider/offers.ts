import { sql } from "drizzle-orm";
import type { Db, Tx } from "../../db";

/**
 * Dispatch (phase1plan.md 8.3 and 9.12): a delivery job is offered to every on-duty rider the moment the shop
 * accepts the order (not when it's packed), with the pickup shop, the drop locality and the deadline. The first
 * rider to take it gets it; the admin can reassign. Only platform-rider deliveries are offered (not courier or
 * the shop's own delivery), and only riders with a phone that can take a push are pushed (every on-duty rider
 * still gets an offer row and sees the job in their list).
 *
 * Runs inside the status-change transaction: push copies are queued notifications rows, sent by the worker
 * after commit, so a rolled-back acceptance never rings anyone.
 */
export async function offerJobToOnDutyRiders(tx: Db | Tx, sellerOrderId: string): Promise<number> {
  const job = await tx.execute<{
    sub_order_no: string;
    store_name: string;
    locality: string;
    promised_by: Date | null;
  }>(sql`
    select so.sub_order_no, st.name as store_name, o.address->>'locality' as locality, so.promised_by
    from seller_orders so join orders o on o.id = so.order_id join stores st on st.id = so.store_id
    join shipments sh on sh.seller_order_id = so.id and sh.kind = 'forward'
    where so.id = ${sellerOrderId} and sh.carrier = 'platform_rider' and sh.rider_user_id is null
    limit 1`);
  const j = job.rows[0];
  if (!j) return 0;

  const offered = await tx.execute<{ rider_user_id: string }>(sql`
    insert into rider_job_offers (seller_order_id, rider_user_id)
    select ${sellerOrderId}, rs.user_id from rider_shifts rs join users u on u.id = rs.user_id
    where rs.on_duty and not u.banned and ',' || u.role || ',' like '%,rider,%'
    on conflict (seller_order_id, rider_user_id) do nothing
    returning rider_user_id`);
  if (!offered.rows.length) return 0;

  const by = j.promised_by
    ? ` Deliver by ${new Date(j.promised_by).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" })}.`
    : "";
  const title = j.promised_by ? `1-hour job: ${j.store_name}` : `New job: ${j.store_name}`;
  const body = `Pick up ${j.sub_order_no} at ${j.store_name}, drop in ${j.locality}.${by} First to take it gets it.`;
  const ids = `{${offered.rows.map((r) => r.rider_user_id).join(",")}}`;
  // In-app for everyone offered; a push copy only for riders whose seller app is registered for pushes.
  await tx.execute(sql`
    insert into notifications (user_id, channel, template_code, title, body, href, status)
    select id, 'inapp', 'rider.job_offer', ${title}, ${body}, '/jobs', 'sent' from users where id = any(${ids}::uuid[])`);
  await tx.execute(sql`
    insert into notifications (user_id, channel, template_code, title, body, href, status)
    select u.id, 'push', 'rider.job_offer', ${title}, ${body}, '/jobs', 'queued' from users u
    where u.id = any(${ids}::uuid[]) and exists (select 1 from devices d where d.user_id = u.id and d.app = 'seller')`);
  return offered.rows.length;
}

/** Tells one rider about a job given to them or taken away (admin reassignment). In-app now, push after commit. */
export async function tellRider(
  tx: Db | Tx,
  riderUserId: string,
  title: string,
  body: string,
): Promise<void> {
  await tx.execute(sql`
    insert into notifications (user_id, channel, template_code, title, body, href, status)
    values (${riderUserId}, 'inapp', 'rider.assignment', ${title}, ${body}, '/jobs', 'sent')`);
  await tx.execute(sql`
    insert into notifications (user_id, channel, template_code, title, body, href, status)
    select ${riderUserId}, 'push', 'rider.assignment', ${title}, ${body}, '/jobs', 'queued'
    where exists (select 1 from devices where user_id = ${riderUserId} and app = 'seller')`);
}
