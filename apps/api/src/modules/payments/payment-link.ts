import { sql } from "drizzle-orm";
import type { Db, Tx } from "../../db";
import { cashfreeEnabled, cashfreeNotifyUrl, createCashfreeLink } from "../../lib/cashfree";
import { journalForOrder } from "../orders/service";

/**
 * "Pay online instead" for cash-on-delivery orders (phase1plan.md, W20): the customer gets a hosted payment
 * link from the payment provider, pays it, and the order turns into a paid online order.
 *
 * Provider-neutral on purpose. Cashfree Payment Links are wired below; the Cashfree webhook
 * (PAYMENT_LINK_EVENT, modules/payments/webhook.ts) calls `applyPaymentLinkPaid`. Without Cashfree keys
 * `paymentLinksEnabled()` is false and the order page simply doesn't offer the option (see docs/integrations.md).
 */

export interface CreateLinkInput {
  /** Our reference, unique per link: `<orderNo>-<n>`. */
  reference: string;
  amountPaise: number;
  description: string;
  customer: { name: string; phone: string };
  /** Where the provider sends the customer after paying. */
  returnUrl: string;
  expiresAt: Date;
  notes: Record<string, string>;
}

export interface CreatedLink {
  /** The provider's id for the link; stored in payments.provider_order_id. */
  id: string;
  url: string;
}

export interface PaymentLinkProvider {
  /** Stored in payments.provider. */
  name: string;
  create(input: CreateLinkInput): Promise<CreatedLink>;
}

/** Cashfree Payment Links (POST /pg/links). The link_id is our reference, so it is what the webhook sends back. */
const cashfreeLinks: PaymentLinkProvider = {
  name: "cashfree",
  async create(input) {
    const link = await createCashfreeLink({
      linkId: input.reference,
      amountPaise: input.amountPaise,
      purpose: input.description,
      customer: input.customer,
      returnUrl: input.returnUrl,
      notifyUrl: cashfreeNotifyUrl(),
      expiresAt: input.expiresAt,
      notes: input.notes,
    });
    return { id: link.link_id, url: link.link_url };
  },
};

/** The active provider's payment links, or null when none is configured. */
function getLinkProvider(): PaymentLinkProvider | null {
  return cashfreeEnabled ? cashfreeLinks : null;
}

export const paymentLinksEnabled = (): boolean => getLinkProvider() !== null;

/** Shop orders that still count towards what the customer owes. */
const LIVE = [
  "confirmed",
  "accepted",
  "packed",
  "ready_for_pickup",
  "out_for_delivery",
  "delivery_failed",
];

/** Can this order switch from cash to online right now? */
export function canPayOnlineInstead(
  order: { payment_method: string; payment_status: string },
  statuses: string[],
): boolean {
  return (
    paymentLinksEnabled() &&
    order.payment_method === "cod" &&
    order.payment_status === "cod_pending" &&
    statuses.some((s) => LIVE.includes(s))
  );
}

const LINK_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Returns a payment link for a COD order, reusing an unexpired one. The amount is what the live shop orders
 * cost without the cash-handling fee (paying online doesn't incur it).
 */
export async function paymentLinkForOrder(
  db: Db,
  opts: { orderId: string; userId: string; returnUrl: string },
): Promise<{ url: string } | { error: string }> {
  const linkProvider = getLinkProvider();
  if (!linkProvider) return { error: "Paying online isn't available for this order." };
  const o = await db.execute<{
    id: string;
    order_no: string;
    payment_method: string;
    payment_status: string;
    address: Record<string, string | null>;
  }>(sql`
    select id, order_no, payment_method, payment_status, address from orders where id = ${opts.orderId} and user_id = ${opts.userId}`);
  const order = o.rows[0];
  if (!order) return { error: "We couldn't find that order." };
  const sos = await db.execute<{ status: string; total_paise: string }>(
    sql`select status, total_paise from seller_orders where order_id = ${order.id}`,
  );
  if (
    !canPayOnlineInstead(
      order,
      sos.rows.map((s) => s.status),
    )
  )
    return { error: "This order can no longer be paid online." };
  const amount = sos.rows
    .filter((s) => LIVE.includes(s.status))
    .reduce((n, s) => n + Number(s.total_paise), 0);

  const existing = await db.execute<{ url: string | null }>(sql`
    select raw->>'url' as url from payments
    where order_id = ${order.id} and provider = ${linkProvider.name} and status = 'created' and amount_paise = ${amount}
      and raw->>'kind' = 'payment_link' and (raw->>'expiresAt')::timestamptz > now() + interval '10 minutes'
    order by created_at desc limit 1`);
  if (existing.rows[0]?.url) return { url: existing.rows[0].url };

  const count = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from payments where order_id = ${order.id}`,
  );
  const expiresAt = new Date(Date.now() + LINK_TTL_MS);
  const link = await linkProvider.create({
    reference: `${order.order_no}-${(count.rows[0]?.n ?? 0) + 1}`,
    amountPaise: amount,
    description: `NEIKart order ${order.order_no}`,
    customer: { name: order.address.name ?? "", phone: order.address.phone ?? "" },
    returnUrl: opts.returnUrl,
    expiresAt,
    notes: { order_id: order.id, order_no: order.order_no },
  });
  await db.execute(sql`
    insert into payments (order_id, provider, provider_order_id, amount_paise, status, raw)
    values (${order.id}, ${linkProvider.name}, ${link.id}, ${amount}, 'created',
      ${JSON.stringify({ kind: "payment_link", url: link.url, expiresAt: expiresAt.toISOString() })}::jsonb)`);
  return { url: link.url };
}

/**
 * The provider's webhook calls this when a payment link is paid. Idempotent. The order becomes a paid online
 * order: no cash to collect, no cash-handling fee, and later cancellations refund through the normal path.
 * Returns false (and changes nothing on the order) when the link is unknown or the amount doesn't match.
 */
export async function applyPaymentLinkPaid(
  tx: Tx,
  opts: {
    linkId: string;
    providerPaymentId: string;
    amountPaise: number;
    method: string | null;
    raw?: unknown;
  },
): Promise<boolean> {
  const p = await tx.execute<{
    id: string;
    order_id: string;
    status: string;
    amount_paise: string;
  }>(sql`
    select id, order_id, status, amount_paise from payments where provider_order_id = ${opts.linkId} for update`);
  const pay = p.rows[0];
  if (!pay) return false;
  if (pay.status === "captured") return true;
  if (Number(pay.amount_paise) !== opts.amountPaise) {
    await tx.execute(
      sql`update payments set failure_reason = 'Amount paid does not match the link', updated_at = now() where id = ${pay.id}`,
    );
    return false;
  }
  await tx.execute(sql`
    update payments set status = 'captured', provider_payment_id = ${opts.providerPaymentId}, method = ${opts.method}, captured_at = now(),
      raw = coalesce(raw, '{}'::jsonb) || jsonb_build_object('payment', ${opts.raw ? JSON.stringify(opts.raw) : null}::jsonb), updated_at = now()
    where id = ${pay.id}`);
  const o = await tx.execute<{ payment_method: string; payment_status: string }>(sql`
    select payment_method, payment_status from orders where id = ${pay.order_id} for update`);
  if (o.rows[0]?.payment_method !== "cod" || o.rows[0]?.payment_status !== "cod_pending") {
    // Paid twice (cash already collected, or already switched). Leave it for an admin to refund.
    await tx.execute(
      sql`update payments set failure_reason = 'Order was no longer awaiting cash; needs a manual refund', updated_at = now() where id = ${pay.id}`,
    );
    return false;
  }
  await tx.execute(sql`
    update orders set payment_method = 'online', payment_status = 'paid', total_paise = total_paise - cod_fee_paise, cod_fee_paise = 0, updated_at = now()
    where id = ${pay.order_id}`);
  await tx.execute(
    sql`update seller_orders set cod_amount_paise = 0, updated_at = now() where order_id = ${pay.order_id}`,
  );
  const live = await tx.execute<{ id: string }>(sql`
    select id from seller_orders where order_id = ${pay.order_id} and status::text = any(${`{${LIVE.join(",")}}`}::text[])`);
  for (const so of live.rows) await journalForOrder(tx, pay.order_id, "capture", so.id);
  return true;
}
