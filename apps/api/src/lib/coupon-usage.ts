import { sql } from "drizzle-orm";

/**
 * A coupon redemption that still uses up the coupon: not on an order whose online payment failed, or that was
 * cancelled before it was paid. Checkout (limits) and the admin's usage report count the same way.
 * `r` is the coupon_redemptions alias.
 */
export const LIVE_REDEMPTION = (r: string) =>
  sql.raw(`not exists (select 1 from orders o_ where o_.id = ${r}.order_id and (o_.payment_status = 'failed'
    or (o_.payment_status = 'pending' and not exists (select 1 from seller_orders so_ where so_.order_id = o_.id and so_.status <> 'cancelled'))))`);

/** Phone numbers are compared by their last 10 digits (+91 98000 00001 = 9800000001). */
export const phoneKey = (phone: string | null | undefined): string | null => {
  const d = (phone ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : null;
};

/** phoneKey in SQL, for a column or expression holding a phone number: its last 10 digits (null if fewer). */
export const PHONE_KEY_SQL = (expr: string) =>
  sql.raw(`(case when length(regexp_replace(coalesce(${expr}, ''), '[^0-9]', '', 'g')) >= 10
    then right(regexp_replace(${expr}, '[^0-9]', '', 'g'), 10) end)`);
