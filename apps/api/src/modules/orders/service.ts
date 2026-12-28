import { sql } from "drizzle-orm";
import { asSystem } from "@toumun/db";
import { canTransition, IllegalTransitionError, type Actor, type OrderStatus } from "@toumun/domain";
import type { Tx } from "../../db";
import { postJournal } from "../../lib/journal";
import { expressAcceptMinutesSql } from "../../lib/express-settings";
import { queueCustomerOrderUpdate } from "../../lib/notify";
import { publishOrderEvent } from "../../lib/order-events";
import { offerJobToOnDutyRiders } from "../rider/offers";
import { sellerAcceptMinutesSql } from "../../lib/platform-config";
import { couponStillClaimable } from "../payments/payment-outcome";

// The delivery code lives in lib/ so the notification worker can put it in the out-for-delivery SMS.
export { deliveryOtp } from "../../lib/delivery-code";

/**
 * The only way a seller order changes status: locks the row, checks the state machine,
 * writes history and runs the stock side effects in the same transaction.
 */
export async function transitionSellerOrder(
  tx: Tx,
  opts: { sellerOrderId: string; to: OrderStatus; actor: Actor; actorId: string | null; note?: string | null },
): Promise<{ from: OrderStatus; to: OrderStatus }> {
  // The state machine is a system step: callers check who may move this order before calling, and its side effects
  // (refunds, rider offers, whole-order money entries) reach past one shop's rows (row-level security, 0022).
  return asSystem(tx, () => transitionSellerOrderAsSystem(tx, opts));
}

async function transitionSellerOrderAsSystem(
  tx: Tx,
  opts: { sellerOrderId: string; to: OrderStatus; actor: Actor; actorId: string | null; note?: string | null },
): Promise<{ from: OrderStatus; to: OrderStatus }> {
  const r = await tx.execute<{ status: OrderStatus; order_id: string }>(sql`select status, order_id from seller_orders where id = ${opts.sellerOrderId} for update`);
  const from = r.rows[0]?.status;
  if (!from) throw new Error("Seller order not found");
  if (!canTransition(from, opts.to, opts.actor)) throw new IllegalTransitionError(from, opts.to, opts.actor);

  const extra =
    opts.to === "rejected" ? sql`, reject_reason = ${opts.note ?? null}` :
    opts.to === "cancelled" ? sql`, cancel_reason = ${opts.note ?? null}` :
    // Every delivery is recorded as on time or late against the 1-hour promise (phase1plan.md 9.12).
    opts.to === "delivered" ? sql`, delivered_at = now(), delivered_late = case when promised_by is null then null else now() > promised_by end, return_by = now() + (
        select make_interval(days => coalesce(max(return_window_days), 0)) from order_items where seller_order_id = ${opts.sellerOrderId})` :
    // A 1-hour order (promised_by set at placement) gives the shop 5 minutes to accept; others get settings.orders.sellerAcceptMinutes (default 30).
    opts.to === "confirmed" ? sql`, accept_by = now() + case when promised_by is null then make_interval(mins => ${sellerAcceptMinutesSql}) else make_interval(mins => ${expressAcceptMinutesSql}) end` :
    sql``;
  await tx.execute(sql`update seller_orders set status = ${opts.to}, version = version + 1, updated_at = now() ${extra} where id = ${opts.sellerOrderId}`);
  await tx.execute(sql`
    insert into order_status_history (seller_order_id, from_status, to_status, actor_type, actor_id, note)
    values (${opts.sellerOrderId}, ${from}, ${opts.to}, ${opts.actor}, ${opts.actorId}, ${opts.note ?? null})`);

  // Stock: reserved at checkout, leaves the shelf when packed, comes back if the order dies first.
  if (opts.to === "packed") {
    await tx.execute(sql`
      update inventory i set on_hand = i.on_hand - oi.qty, reserved = i.reserved - oi.qty
      from order_items oi where oi.seller_order_id = ${opts.sellerOrderId} and i.variant_id = oi.variant_id`);
    await recordOwnStoreMovements(tx, opts.sellerOrderId, "sale", -1, opts.actorId);
  }
  if ((opts.to === "cancelled" || opts.to === "rejected") && ["payment_pending", "confirmed", "accepted"].includes(from)) {
    await tx.execute(sql`
      update inventory i set reserved = greatest(i.reserved - oi.qty, 0)
      from order_items oi where oi.seller_order_id = ${opts.sellerOrderId} and i.variant_id = oi.variant_id`);
  }
  if (opts.to === "cancelled" && (from === "packed" || from === "ready_for_pickup")) {
    await tx.execute(sql`
      update inventory i set on_hand = i.on_hand + oi.qty
      from order_items oi where oi.seller_order_id = ${opts.sellerOrderId} and i.variant_id = oi.variant_id`);
    await recordOwnStoreMovements(tx, opts.sellerOrderId, "return", 1, opts.actorId);
  }
  // A failed delivery back at the shop: the parcel was never opened, so it goes back on the shelf.
  if (opts.to === "rto_delivered") {
    await tx.execute(sql`
      update inventory i set on_hand = i.on_hand + oi.qty
      from order_items oi where oi.seller_order_id = ${opts.sellerOrderId} and i.variant_id = oi.variant_id`);
    await recordOwnStoreMovements(tx, opts.sellerOrderId, "return", 1, opts.actorId);
  }
  // Returns and parcels back from a failed delivery are refunded only after an admin approves (9.3).
  if (opts.to === "rejected" || opts.to === "cancelled" || opts.to === "refunded" || opts.to === "return_received" || opts.to === "rto_delivered") {
    await queueRefundIfPaid(tx, opts.sellerOrderId, opts.note ?? opts.to, refundNeedsApproval(from, opts.to, opts.actor));
  }
  // Dispatch: the delivery job goes to every on-duty rider as soon as the shop accepts (phase1plan.md 9.12).
  if (opts.to === "accepted") await offerJobToOnDutyRiders(tx, opts.sellerOrderId);
  // The customer hears about it: bell row now, email/WhatsApp copies after commit (worker).
  if (opts.actor !== "customer") await queueCustomerOrderUpdate(tx, opts.sellerOrderId, opts.to, opts.note ?? null);
  // Open tracking pages update live (sent on commit only).
  await publishOrderEvent(tx, { orderId: r.rows[0]!.order_id, sellerOrderId: opts.sellerOrderId, status: opts.to });
  return { from, to: opts.to };
}

/**
 * Own-store stock history (phase2plan.md 4.19): every unit that leaves or comes back to the warehouse through an
 * order is a movement, so on hand always equals the sum of movements. Only own-store rows (inventory.location_id
 * set); marketplace shops keep their own simpler history.
 */
async function recordOwnStoreMovements(tx: Tx, sellerOrderId: string, reason: "sale" | "return", sign: 1 | -1, actorId: string | null) {
  await tx.execute(sql`
    insert into inventory_movements (variant_id, delta, reason, ref_type, ref_id, actor_id, location_id)
    select oi.variant_id, ${sign} * oi.qty, ${reason}, 'seller_order', ${sellerOrderId}, ${actorId}, i.location_id
    from order_items oi join inventory i on i.variant_id = oi.variant_id
    where oi.seller_order_id = ${sellerOrderId} and i.location_id is not null`);
}

/**
 * Who approves refunds (phase1plan.md 9.3). Refunds that follow a fixed rule go out automatically: payment
 * failed, the seller rejected the order, the customer cancelled before packing, the order timed out.
 * Every other refund (cancellation after packing, returns) waits for an admin, unless the move itself
 * was made by an admin, which is the approval.
 */
export function refundNeedsApproval(from: OrderStatus, to: OrderStatus, actor: Actor): boolean {
  if (actor === "admin") return false;
  if (to === "rejected") return false;
  if (to === "cancelled" && (from === "payment_pending" || from === "confirmed" || from === "accepted")) return false;
  return true;
}

/**
 * Records a refund owed for a paid online seller order. The worker sends `pending` refunds; one outside
 * the automatic rules is created `awaiting_approval` and waits for an admin.
 */
async function queueRefundIfPaid(tx: Tx, sellerOrderId: string, reason: string, needsApproval: boolean) {
  const r = await tx.execute<{ payment_id: string; total_paise: string; order_id: string }>(sql`
    select p.id as payment_id, so.total_paise, so.order_id from seller_orders so
    join orders o on o.id = so.order_id
    join payments p on p.order_id = o.id and p.status in ('captured', 'partially_refunded')
    where so.id = ${sellerOrderId} and o.payment_method = 'online' limit 1`);
  const row = r.rows[0];
  if (!row) return;
  // Never owe the same order twice (a return after an earlier partial refund keeps only what is left).
  const already = await tx.execute<{ sum: string }>(sql`
    select coalesce(sum(amount_paise), 0) as sum from refunds where seller_order_id = ${sellerOrderId} and status <> 'rejected' and status <> 'failed'`);
  const amount = Number(row.total_paise) - Number(already.rows[0]?.sum ?? 0);
  if (amount <= 0) return;
  await tx.execute(sql`
    insert into refunds (payment_id, seller_order_id, amount_paise, reason, status)
    values (${row.payment_id}, ${sellerOrderId}, ${amount}, ${reason}, ${needsApproval ? "awaiting_approval" : "pending"})`);
}

/**
 * Money for one seller order, as a balanced entry:
 *   received (+ platform-funded discount) = seller payable + commission + GST + payment fee + GST on it + TCS + TDS
 *   + delivery (+ COD fee).
 * The payment fee the shop pays on an online order (docs/adr/017-payment-fee.md) is platform revenue of its own
 * (payment_fee_revenue), apart from commission, and its GST is owed like GST on commission (payment_fee_gst). A refund
 * reverses this entry line by line in proportion (lib/refund-reversal.ts), so the fee comes back with commission.
 * Seller gross is snapshotted at checkout, so platform-funded coupons and NEIKart special offers never reduce what
 * the shop is paid; the platform's share is booked as marketing expense.
 */
export async function journalForOrder(tx: Tx, orderId: string, kind: "capture" | "cod_collect", sellerOrderId?: string) {
  const o = await tx.execute<{ coupon_funded_by: string | null }>(sql`select coupon_funded_by from orders where id = ${orderId}`);
  const platformFunded = o.rows[0]?.coupon_funded_by === "platform";
  const sos = await tx.execute<{
    id: string; seller_id: string; discount_paise: string; delivery_fee_paise: string; total_paise: string; cod_amount_paise: string;
    commission_paise: string; gst_on_commission_paise: string; tcs_paise: string; tds_paise: string; payable_paise: string;
    payment_fee_paise: string; gst_on_payment_fee_paise: string; is_platform_owned: boolean; platform_offer_paise: string;
  }>(sql`select so.*, se.is_platform_owned,
      -- NEIKart special offers (phase2plan.md 4.9): the line's offer saving, paid by the platform, not the shop.
      (select coalesce(sum(oi.unit_price_paise * oi.qty - oi.line_total_paise), 0) from order_items oi
        where oi.seller_order_id = so.id and oi.promotion_id in (select id from special_offers)) as platform_offer_paise
    from seller_orders so join sellers se on se.id = so.seller_id
    where so.order_id = ${orderId} ${sellerOrderId ? sql`and so.id = ${sellerOrderId}` : sql``}`);

  for (const so of sos.rows) {
    const total = Number(so.total_paise);
    const received = kind === "cod_collect" ? Number(so.cod_amount_paise) : total;
    const codFee = Math.max(0, received - total);
    await postJournal(tx, {
      kind,
      refType: "seller_order",
      refId: so.id,
      idempotencyKey: `${kind}:${so.id}`,
      memo: kind === "capture" ? "Online payment captured" : "Cash collected on delivery",
      lines: [
        { account: kind === "capture" ? "gateway_clearing" : "cod_receivable", debit: received },
        { account: "marketing_expense", debit: (platformFunded ? Number(so.discount_paise) : 0) + Number(so.platform_offer_paise) },
        // The own store's sales are the owner's own revenue, kept apart from commission income (phase2plan.md 4.18).
        so.is_platform_owned
          ? { account: "own_sales_revenue", credit: Number(so.payable_paise) }
          : { account: `seller_payable:${so.seller_id}`, sellerId: so.seller_id, credit: Number(so.payable_paise) },
        { account: "commission_revenue", credit: Number(so.commission_paise) },
        { account: "gst_output", credit: Number(so.gst_on_commission_paise) },
        { account: "payment_fee_revenue", credit: Number(so.payment_fee_paise) },
        { account: "payment_fee_gst", credit: Number(so.gst_on_payment_fee_paise) },
        { account: "tcs_payable", credit: Number(so.tcs_paise) },
        { account: "tds_payable", credit: Number(so.tds_paise) },
        { account: "delivery_revenue", credit: Number(so.delivery_fee_paise) + codFee },
      ],
    });
  }
}

/**
 * Marks an online order paid exactly once (checkout return, the order page and the webhook can all call this).
 * Returns the seller orders that just became confirmed (empty if this payment was already captured).
 *
 * Money that comes in is never lost or kept for nothing:
 *  - waiting shop orders are confirmed, unless an earlier attempt failed (its offer-code use was given back,
 *    payments/payment-outcome.ts) and the code has since run out: then they are cancelled and, being paid, refunded
 *    automatically, because the order can't be honoured at the price paid;
 *  - shop orders already cancelled before the money arrived (the 15-minute unpaid-order job, or the customer) get
 *    an automatic refund through the normal refund path.
 */
export async function markOrderPaid(tx: Tx, opts: { orderId: string; providerOrderId: string; providerPaymentId: string; method: string | null; raw?: unknown }): Promise<string[]> {
  const p = await tx.execute<{ id: string; status: string; amount_paise: string }>(sql`
    select id, status, amount_paise from payments where order_id = ${opts.orderId} and provider_order_id = ${opts.providerOrderId} for update`);
  const pay = p.rows[0];
  if (!pay) throw new Error("Payment not found for order");
  if (pay.status === "captured") return [];
  const o = await tx.execute<{ payment_status: string }>(sql`select payment_status from orders where id = ${opts.orderId} for update`);
  const sos = await tx.execute<{ id: string; status: OrderStatus }>(sql`select id, status from seller_orders where order_id = ${opts.orderId}`);
  const waiting = sos.rows.filter((so) => so.status === "payment_pending");
  // Checked before the order turns 'paid', so its own (given back) offer-code use isn't counted against it.
  const honour = waiting.length > 0 && (o.rows[0]?.payment_status !== "failed" || (await couponStillClaimable(tx, opts.orderId)));

  await tx.execute(sql`
    update payments set status = 'captured', provider_payment_id = ${opts.providerPaymentId}, method = ${opts.method},
      captured_at = now(), raw = ${opts.raw ? JSON.stringify(opts.raw) : null}::jsonb, updated_at = now()
    where id = ${pay.id}`);
  await tx.execute(sql`update orders set payment_status = 'paid', updated_at = now() where id = ${opts.orderId}`);
  const confirmed: string[] = [];
  for (const so of waiting) {
    if (honour) {
      await transitionSellerOrder(tx, { sellerOrderId: so.id, to: "confirmed", actor: "system", actorId: null, note: "Payment received" });
      confirmed.push(so.id);
    } else {
      await transitionSellerOrder(tx, {
        sellerOrderId: so.id,
        to: "cancelled",
        actor: "system",
        actorId: null,
        note: "Your payment came through after the offer code ran out, so we're refunding it in full",
      });
    }
  }
  for (const so of sos.rows) {
    if (so.status === "cancelled") await queueRefundIfPaid(tx, so.id, "Payment arrived after the order was cancelled", false);
  }
  await journalForOrder(tx, opts.orderId, "capture");
  return confirmed;
}
