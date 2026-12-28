import { createHash } from "node:crypto";
import type { Context } from "hono";
import { sql } from "drizzle-orm";
import { db } from "../../db";
import { noteSignal } from "../../lib/security-alerts";
import { toPaise, verifyCashfreeWebhook } from "../../lib/cashfree";
import { notifySellerOrdersConfirmed } from "../../lib/notify";
import { markOrderPaid } from "../orders/service";
import { applyPaymentLinkPaid } from "./payment-link";
import { markPaymentFailed } from "./payment-outcome";

interface CashfreeEvent {
  type?: string;
  event_time?: string;
  data?: {
    /** Payment webhooks: the order. PAYMENT_LINK_EVENT: the order behind the link, with its transaction. */
    order?: {
      order_id?: string;
      order_amount?: number;
      order_currency?: string;
      transaction_id?: string | number;
      transaction_status?: string;
    };
    payment?: {
      cf_payment_id?: string | number;
      payment_status?: string;
      payment_amount?: number;
      payment_currency?: string;
      payment_message?: string | null;
      payment_group?: string | null;
    };
    refund?: { refund_id?: string; cf_refund_id?: string | number; refund_status?: string };
    // PAYMENT_LINK_EVENT
    link_id?: string;
    link_status?: string;
    link_amount_paid?: number;
    link_currency?: string;
  };
}

/** One stable id per real-world event, so Cashfree's at-least-once retries are applied once. */
function eventKey(e: CashfreeEvent, raw: string): string {
  const d = e.data ?? {};
  const type = e.type ?? "unknown";
  if (type === "PAYMENT_LINK_EVENT" && d.link_id)
    return `cashfree:${type}:${d.link_id}:${d.link_status}:${d.order?.transaction_id ?? ""}`;
  if (d.payment?.cf_payment_id) return `cashfree:${type}:${d.payment.cf_payment_id}`;
  if (d.refund?.cf_refund_id)
    return `cashfree:${type}:${d.refund.cf_refund_id}:${d.refund.refund_status ?? ""}`;
  return `cashfree:${type}:${createHash("sha256").update(raw).digest("hex")}`;
}

/**
 * Cashfree webhooks: the safety net for customers who pay and close the app before returning, and the way
 * "Pay online instead" links become paid. Verified against the raw body (x-webhook-signature over
 * x-webhook-timestamp + body), recorded once per event, then applied idempotently.
 */
export async function cashfreeWebhook(c: Context) {
  const raw = await c.req.text();
  if (raw.length > 256_000) return c.json({ error: "Too large" }, 413);
  const check = verifyCashfreeWebhook(
    raw,
    c.req.header("x-webhook-signature") ?? "",
    c.req.header("x-webhook-timestamp") ?? "",
  );
  if (check === "stale") return c.json({ error: "Stale webhook" }, 400);
  if (check !== "ok") {
    noteSignal(db, "webhook_bad_signature", "Cashfree");
    return c.json({ error: "Invalid signature" }, 401);
  }

  let event: CashfreeEvent;
  try {
    event = JSON.parse(raw) as CashfreeEvent;
  } catch {
    return c.json({ error: "Bad payload" }, 400);
  }
  const type = event.type ?? "unknown";
  const key = eventKey(event, raw);

  const inserted = await db.execute(sql`
    insert into payment_webhook_events (provider, provider_event_id, event_type, payload, signature_ok)
    values ('cashfree', ${key}, ${type}, ${raw}::jsonb, true)
    on conflict (provider_event_id) do nothing returning id`);
  if (inserted.rows.length === 0) {
    const prior = await db.execute<{ processed_at: Date | null }>(
      sql`select processed_at from payment_webhook_events where provider_event_id = ${key}`,
    );
    // Already applied: acknowledge. Recorded but not applied (we failed mid-way): apply again; every step is idempotent.
    if (prior.rows[0]?.processed_at) return c.json({ ok: true, duplicate: true });
  }

  const d = event.data ?? {};
  const pay = d.payment;
  const cfOrderId = d.order?.order_id;
  if (type === "PAYMENT_SUCCESS_WEBHOOK" && pay && cfOrderId && pay.payment_status === "SUCCESS") {
    const p = await db.execute<{ order_id: string; amount_paise: string }>(sql`
      select order_id, amount_paise from payments where provider = 'cashfree' and provider_order_id = ${cfOrderId}`);
    const row = p.rows[0];
    const currency = pay.payment_currency ?? d.order?.order_currency ?? "INR";
    if (
      row &&
      pay.payment_amount !== undefined &&
      toPaise(pay.payment_amount) === Number(row.amount_paise) &&
      currency === "INR"
    ) {
      const confirmed = await db.transaction((tx) =>
        markOrderPaid(tx, {
          orderId: row.order_id,
          providerOrderId: cfOrderId,
          providerPaymentId: String(pay.cf_payment_id),
          method: pay.payment_group ?? null,
          raw: pay,
        }),
      );
      await notifySellerOrdersConfirmed(db, confirmed);
    }
  } else if (
    (type === "PAYMENT_FAILED_WEBHOOK" || type === "PAYMENT_USER_DROPPED_WEBHOOK") &&
    cfOrderId
  ) {
    // The order turns 'failed' (its offer-code use is given back now); a late success still settles it (markOrderPaid).
    await db.transaction((tx) =>
      markPaymentFailed(tx, {
        provider: "cashfree",
        providerOrderId: cfOrderId,
        reason: (pay?.payment_message || (type === "PAYMENT_USER_DROPPED_WEBHOOK" ? "Payment window closed" : "Payment failed")).slice(0, 300),
      }),
    );
  } else if (
    type === "PAYMENT_LINK_EVENT" &&
    d.link_id &&
    d.link_status === "PAID" &&
    d.link_amount_paid !== undefined
  ) {
    const order = d.order;
    await db.transaction((tx) =>
      applyPaymentLinkPaid(tx, {
        linkId: d.link_id!,
        providerPaymentId: String(order?.transaction_id ?? `${d.link_id}_paid`),
        amountPaise: toPaise(d.link_amount_paid!),
        method: null,
        raw: order ?? null,
      }),
    );
  }
  // Refund status webhooks are recorded above for the audit trail; the refund worker already marked them sent.
  await db.execute(
    sql`update payment_webhook_events set processed_at = now() where provider_event_id = ${key}`,
  );
  return c.json({ ok: true });
}
