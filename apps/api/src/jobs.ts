import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { EXPRESS, IllegalTransitionError } from "@toumun/domain";
import type { Db } from "./db";
import { postJournal } from "./lib/journal";
import { expressCancelGraceSql } from "./lib/express-settings";
import { reversalLines } from "./lib/refund-reversal";
import { notifyExpressStage, type ExpressStage } from "./lib/order-alerts";
import { CashfreeError, cashfreeEnabled, createCashfreeRefund, getCashfreeRefund } from "./lib/cashfree";
import { transitionSellerOrder } from "./modules/orders/service";
import { closeAfterRefund } from "./modules/orders/returns";

/** Back-in-stock and price-drop alerts (stock_alerts). Idempotent: each alert is sent once. */
export { sendStockAlerts } from "./modules/engagement/alerts-job";

/** Online orders the customer never paid for give their stock back after this long (phase1plan.md 9.2, step 7). */
export const UNPAID_MINUTES = 15;

async function cancelEach(db: Db, ids: string[], note: string): Promise<number> {
  let n = 0;
  for (const id of ids) {
    try {
      await db.transaction((tx) =>
        transitionSellerOrder(tx, {
          sellerOrderId: id,
          to: "cancelled",
          actor: "system",
          actorId: null,
          note,
        }),
      );
      n++;
    } catch (e) {
      // Another actor moved it first (paid, accepted): nothing to do.
      if (!(e instanceof IllegalTransitionError)) throw e;
    }
  }
  return n;
}

/** Cancels unpaid online orders and releases their reserved stock. */
export async function expireUnpaidOrders(db: Db, now = new Date()): Promise<number> {
  const r = await db.execute<{ id: string; order_id: string }>(sql`
    select id, order_id from seller_orders
    where status = 'payment_pending' and created_at < ${new Date(now.getTime() - UNPAID_MINUTES * 60_000)} limit 200`);
  const n = await cancelEach(
    db,
    r.rows.map((x) => x.id),
    "Payment not completed in time",
  );
  const orderIds = [...new Set(r.rows.map((x) => x.order_id))];
  if (orderIds.length) {
    await db.execute(sql`update payments set status = 'failed', failure_reason = 'Not paid in time', updated_at = now()
      where status = 'created' and order_id = any(${`{${orderIds.join(",")}}`}::uuid[])`);
  }
  return n;
}

/** Cancels orders the shop did not accept before their deadline. A paid order gets a refund queued. */
export async function cancelUnacceptedOrders(db: Db, now = new Date()): Promise<number> {
  const r = await db.execute<{ id: string }>(
    // A 1-hour order alerts the admin at its 5-minute accept deadline and is only cancelled after a grace period.
    sql`select id from seller_orders where status = 'confirmed'
      and accept_by < ${now}::timestamptz - case when promised_by is null then interval '0' else make_interval(mins => ${expressCancelGraceSql}) end
      limit 200`,
  );
  return cancelEach(
    db,
    r.rows.map((x) => x.id),
    "The shop didn't accept the order in time",
  );
}

type RefundRow = {
  id: string;
  seller_order_id: string;
  amount_paise: string;
  reason: string;
  provider: "cashfree" | "razorpay" | "simulator";
  provider_payment_id: string | null;
  /** The Cashfree order the money was paid against (for a payment link, the order behind the link). */
  provider_order_ref: string | null;
  payment_id: string;
};

/** Cashfree refund ids: our refund id without dashes (also sent as the idempotency key, with dashes). */
const cashfreeRefundId = (id: string) => id.replaceAll("-", "");

/**
 * Sends one refund. A call that errors or times out may still have reached Cashfree, so before a refund is called
 * failed (which lets staff raise a new one under a new id: a double refund if the first went through) Cashfree is
 * asked about this refund id: found → treated as sent; not found after Cashfree refused the request → failed; no
 * answer, or not found after a timeout → "unknown" (stays pending and is sent again under the same id).
 */
async function sendOneRefund(
  rf: RefundRow,
): Promise<{ outcome: "sent"; providerRefundId: string } | { outcome: "failed" | "unknown" }> {
  if (rf.provider === "razorpay") {
    console.error(`refund ${rf.id} failed: Razorpay is no longer connected; refund this payment by hand`);
    return { outcome: "failed" };
  }
  if (rf.provider !== "cashfree") return { outcome: "sent", providerRefundId: `sim_rfnd_${randomUUID().replaceAll("-", "").slice(0, 14)}` };
  if (!cashfreeEnabled || !rf.provider_order_ref) {
    console.error(`refund ${rf.id} failed: Cashfree is not configured`);
    return { outcome: "failed" };
  }
  try {
    // refund_id and the idempotency key are both our refund id, so a retry can't refund twice.
    const res = await createCashfreeRefund(rf.provider_order_ref, {
      refundId: cashfreeRefundId(rf.id),
      amountPaise: Number(rf.amount_paise),
      note: rf.reason,
      idempotencyKey: rf.id,
    });
    return { outcome: "sent", providerRefundId: String(res.cf_refund_id) };
  } catch (e) {
    console.error(`refund ${rf.id}: Cashfree call failed, checking its status`, e instanceof Error ? e.message : "unknown");
    // A clear refusal (4xx other than a duplicate id) means Cashfree didn't take it; anything else might have gone through.
    const refused = e instanceof CashfreeError && e.status >= 400 && e.status < 500 && e.status !== 409;
    try {
      const found = await getCashfreeRefund(rf.provider_order_ref, cashfreeRefundId(rf.id));
      if (found.refund_status === "CANCELLED" || found.refund_status === "REJECTED") return { outcome: "failed" };
      return { outcome: "sent", providerRefundId: String(found.cf_refund_id) };
    } catch (again) {
      if (again instanceof CashfreeError && again.status === 404 && refused) return { outcome: "failed" };
      return { outcome: "unknown" };
    }
  }
}

/**
 * Sends queued refunds. Cashfree when keys are set, otherwise the development simulator.
 * The money side reverses the capture entry of that seller order line for line, so the ledger stays balanced.
 */
export async function sendPendingRefunds(db: Db): Promise<{ processed: number; failed: number }> {
  const r = await db.execute<RefundRow>(sql`
    select rf.id, rf.seller_order_id, rf.amount_paise, rf.reason, p.provider, p.provider_payment_id, p.id as payment_id,
      case when p.raw->>'kind' = 'payment_link' then p.raw->'payment'->>'order_id' else p.provider_order_id end as provider_order_ref
    from refunds rf join payments p on p.id = rf.payment_id where rf.status = 'pending' order by rf.created_at limit 50`);
  let processed = 0;
  let failed = 0;
  for (const rf of r.rows) {
    const sent = await sendOneRefund(rf);
    if (sent.outcome !== "sent") {
      if (sent.outcome === "failed") {
        failed++;
        await db.execute(
          sql`update refunds set status = 'failed', updated_at = now() where id = ${rf.id} and status = 'pending'`,
        );
      }
      // "unknown": stays pending and is asked again next time, under the same refund id, so it is never paid twice.
      continue;
    }
    const providerRefundId = sent.providerRefundId;
    await db.transaction(async (tx) => {
      const done = await tx.execute(sql`
        update refunds set status = 'processed', provider_refund_id = ${providerRefundId}, updated_at = now()
        where id = ${rf.id} and status = 'pending' returning id`);
      if (!done.rows[0]) return;
      const lines = await tx.execute<{
        code: string;
        seller_id: string | null;
        debit_paise: string;
        credit_paise: string;
      }>(sql`
        select a.code, a.seller_id, l.debit_paise, l.credit_paise from journal_entries e
        join ledger_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id
        where e.idempotency_key = ${`capture:${rf.seller_order_id}`}`);
      if (lines.rows.length)
        await postJournal(tx, {
          kind: "refund",
          refType: "refund",
          refId: rf.id,
          idempotencyKey: `refund:${rf.id}`,
          memo: `Refund: ${rf.reason}`,
          // Partial refunds (an amount or some items) reverse in proportion; a full refund flips every line.
          lines: reversalLines(lines.rows, Number(rf.amount_paise)),
        });
      await tx.execute(sql`
        update payments p set updated_at = now(), status = case
          when (select coalesce(sum(amount_paise), 0) from refunds where payment_id = p.id and status = 'processed') >= p.amount_paise then 'refunded'
          else 'partially_refunded' end
        where p.id = ${rf.payment_id}`);
      // A received return is closed (return_received → refunded) once its refund is out.
      await closeAfterRefund(tx, rf.seller_order_id);
    });
    processed++;
  }
  return { processed, failed };
}

/**
 * 1-hour delivery (phase1plan.md 9.12): warns operations about open orders whose promised time
 * passed in the last minute, so each order is reported once by the every-minute schedule.
 * `delivered_late` itself is set when the order is delivered.
 */
export async function reportLateDeliveries(db: Db, now = new Date()): Promise<number> {
  const r = await db.execute<{
    id: string;
    sub_order_no: string;
    status: string;
    promised_by: Date;
  }>(sql`
    select id, sub_order_no, status, promised_by from seller_orders
    where promised_by is not null and promised_by <= ${now} and promised_by > ${new Date(now.getTime() - 60_000)}
      and status in ('accepted', 'packed', 'ready_for_pickup', 'out_for_delivery')`);
  for (const so of r.rows)
    console.warn(
      `1-hour delivery running late: ${so.sub_order_no} (${so.status}), promised by ${new Date(so.promised_by).toISOString()}`,
    );
  return r.rows.length;
}

/**
 * 1-hour delivery clock (phase1plan.md 9.12), every minute. For each open 1-hour order:
 *  - accept_reminder: 3 minutes after the order reached the shop (2 left) and still not accepted → second alert to the shop;
 *  - accept_overdue: the 5-minute accept deadline passed → the admin is alerted (and the shop again);
 *  - pack_reminder: 5 minutes before the pack deadline and still not packed → alert to the shop;
 *  - pack_overdue: the pack deadline passed → the admin is alerted.
 * Each stage is sent once per order: the shop's in-app row for that stage is the marker, so re-runs send nothing.
 */
export async function sendExpressAlerts(db: Db, now = new Date()): Promise<number> {
  const stages: {
    stage: ExpressStage;
    status: string;
    deadline: "accept_by" | "pack_by";
    leadMinutes: number;
  }[] = [
    {
      stage: "accept_reminder",
      status: "confirmed",
      deadline: "accept_by",
      leadMinutes: EXPRESS.acceptMinutes - 3,
    },
    { stage: "accept_overdue", status: "confirmed", deadline: "accept_by", leadMinutes: 0 },
    { stage: "pack_reminder", status: "accepted", deadline: "pack_by", leadMinutes: 5 },
    { stage: "pack_overdue", status: "accepted", deadline: "pack_by", leadMinutes: 0 },
  ];
  let sent = 0;
  for (const s of stages) {
    // nosemgrep: neikart-no-raw-sql-building -- deadline column name from the fixed stages list above
    const col = sql.raw(s.deadline);
    const r = await db.execute<{ id: string; deadline: Date }>(sql`
      select so.id, so.${col} as deadline from seller_orders so
      where so.status = ${s.status} and so.promised_by is not null and so.${col} is not null
        and so.promised_by > ${now}::timestamptz - interval '2 hours'
        and so.${col} - make_interval(mins => ${s.leadMinutes}) <= ${now}::timestamptz
        ${s.leadMinutes > 0 ? sql`and so.${col} > ${now}::timestamptz` : sql``}
        and not exists (select 1 from notifications n where n.template_code = ${`express.${s.stage}`} and n.href = '/orders?focus=' || so.id::text)
      limit 100`);
    for (const so of r.rows) {
      await notifyExpressStage(db, so.id, s.stage, new Date(so.deadline));
      sent++;
    }
  }
  return sent;
}
