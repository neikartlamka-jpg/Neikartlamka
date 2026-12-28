import { sql } from "drizzle-orm";
import type { Tx } from "../../db";
import { loadCoupon } from "../checkout/price";

/**
 * A payment attempt that failed: Cashfree's PAYMENT_FAILED_WEBHOOK or PAYMENT_USER_DROPPED_WEBHOOK, or "Decline" in
 * the payment simulator. Idempotent and safe in any order with a success:
 *  - the payment row is locked first (as markOrderPaid does), so a success and a failure for the same attempt
 *    never interleave; a payment already captured, or closed by the unpaid-order job, is left alone;
 *  - the order becomes payment_status 'failed', which gives its offer-code use back at once (LIVE_REDEMPTION in
 *    lib/coupon-usage.ts stops counting it), so a code with one use left is free for someone else straight away.
 *
 * The order itself stays open, with its items held, until the 15-minute unpaid-order job (jobs.ts
 * expireUnpaidOrders) cancels it and gives the stock back, the same as any unpaid order. That is on purpose: a
 * failed attempt doesn't close the Cashfree order (the customer can pay again with another method in the same
 * window), and the order page and app offer "Pay now" with "We hold your items for 15 minutes". A payment that
 * then succeeds re-claims the offer code (markOrderPaid → couponStillClaimable) or is refunded automatically.
 */
export async function markPaymentFailed(
  tx: Tx,
  opts: { provider: "cashfree" | "simulator"; providerOrderId: string; reason: string },
): Promise<boolean> {
  const p = await tx.execute<{ id: string; order_id: string; status: string }>(sql`
    select id, order_id, status from payments
    where provider = ${opts.provider} and provider_order_id = ${opts.providerOrderId} for update`);
  const pay = p.rows[0];
  if (!pay || pay.status !== "created") return false;
  await tx.execute(sql`update payments set failure_reason = ${opts.reason}, updated_at = now() where id = ${pay.id}`);
  const o = await tx.execute(sql`
    update orders set payment_status = 'failed', updated_at = now()
    where id = ${pay.order_id} and payment_method = 'online' and payment_status = 'pending' returning id`);
  return o.rows.length > 0;
}

/**
 * Takes an order's offer-code use again after a failed attempt gave it back (see markPaymentFailed): true when the
 * order has no code, or the code still has a use left for this customer, phone and device under the same limits
 * and the same row lock as checkout.place. Call it while the order is still 'failed', so its own use isn't counted.
 * Only the use limits are checked again: the code was valid when the order was placed, and its price is fixed.
 */
export async function couponStillClaimable(tx: Tx, orderId: string): Promise<boolean> {
  const r = await tx.execute<{ code: string; user_id: string; phone: string | null; device_id: string | null; verified_phone: string | null }>(sql`
    select c.code, r.user_id, r.phone, r.device_id, case when u.phone_number_verified then u.phone_number end as verified_phone
    from coupon_redemptions r join coupons c on c.id = r.coupon_id left join users u on u.id = r.user_id
    where r.order_id = ${orderId} limit 1`);
  const used = r.rows[0];
  if (!used) return true;
  await tx.execute(sql`select id from coupons where code = ${used.code} for update`);
  const c = await loadCoupon(tx, used.code, used.user_id, {
    phone: used.phone,
    verifiedPhone: used.verified_phone,
    deviceId: used.device_id,
  });
  if (!c) return false;
  return [c.usesLeft, c.usesLeftForUser, c.usesLeftForPhone, c.usesLeftForDevice].every((n) => n == null || n >= 1);
}
