import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import type { PaymentHandoff } from "@toumun/contracts";
import type { Db } from "../../db";
import { env } from "../../env";
import {
  cashfreeEnabled,
  cashfreeMode,
  cashfreeNotifyUrl,
  cashfreeSafeId,
  createCashfreeOrder,
  getCashfreeOrder,
  getCashfreeOrderPayments,
  toPaise,
} from "../../lib/cashfree";
import { notifySellerOrdersConfirmed } from "../../lib/notify";
import { markOrderPaid } from "../orders/service";

/** A Cashfree order outlives the 15-minute unpaid-order cancel (jobs.ts UNPAID_MINUTES) only slightly. */
const ORDER_TTL_MS = 20 * 60_000;

type PaymentRow = {
  provider: string;
  provider_order_id: string;
  amount_paise: string;
  raw: { payment_session_id?: string } | null;
};

/** The handoff a client needs to open checkout for one payment row. */
export function handoffFor(
  row: PaymentRow,
  prefill: { name: string; contact: string },
): PaymentHandoff {
  const cashfree = row.provider === "cashfree";
  return {
    provider: cashfree ? "cashfree" : "simulator",
    mode: cashfree ? cashfreeMode : null,
    paymentSessionId: cashfree ? (row.raw?.payment_session_id ?? null) : null,
    providerOrderId: row.provider_order_id,
    amountPaise: Number(row.amount_paise),
    currency: "INR",
    prefill,
  };
}

/**
 * Finds or starts the online payment for an order: a Cashfree order (payment_session_id) when keys are set,
 * otherwise a simulator payment. An unpaid, still-open payment of the same amount is reused.
 */
export async function paymentHandoff(
  db: Db,
  opts: {
    orderId: string;
    orderNo: string;
    userId: string;
    amountPaise: number;
    prefill: { name: string; contact: string };
  },
): Promise<PaymentHandoff> {
  // One payment start per order at a time: two taps (or a retried request) racing each other must not open two
  // Cashfree orders for one order. The second waits here, then finds and reuses the first's payment.
  const row = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`payment:${opts.orderId}`}, 0))`);
    const provider = cashfreeEnabled ? "cashfree" : "simulator";
    const existing = await tx.execute<PaymentRow>(sql`
      select provider, provider_order_id, amount_paise, raw from payments
      where order_id = ${opts.orderId} and status = 'created' and provider = ${provider} and amount_paise = ${opts.amountPaise}
        and coalesce(raw->>'kind', '') <> 'payment_link'
        and (provider = 'simulator' or created_at > now() - make_interval(secs => ${Math.floor(ORDER_TTL_MS / 1000) - 120}))
      order by created_at desc limit 1`);
    let row = existing.rows[0];
    if (!row) {
      let providerOrderId: string;
      let raw: Record<string, unknown> | null = null;
      if (cashfreeEnabled) {
        providerOrderId = cashfreeSafeId(`${opts.orderNo}_${randomBytes(4).toString("hex")}`);
        const cf = await createCashfreeOrder({
          orderId: providerOrderId,
          amountPaise: opts.amountPaise,
          customer: { id: opts.userId, name: opts.prefill.name, phone: opts.prefill.contact },
          // Cashfree sends the customer here after a redirect checkout; the order page re-checks the status.
          returnUrl: `${env.WEB_URL}/orders/${opts.orderId}?payment=return`,
          notifyUrl: cashfreeNotifyUrl(),
          expiresAt: new Date(Date.now() + ORDER_TTL_MS),
          tags: { order_id: opts.orderId, order_no: opts.orderNo },
        });
        raw = {
          kind: "order",
          payment_session_id: cf.payment_session_id,
          cf_order_id: String(cf.cf_order_id),
        };
      } else {
        providerOrderId = `sim_order_${randomBytes(8).toString("hex")}`;
      }
      await tx.execute(sql`
        insert into payments (order_id, provider, provider_order_id, amount_paise, raw)
        values (${opts.orderId}, ${provider}, ${providerOrderId}, ${opts.amountPaise}, ${raw ? JSON.stringify(raw) : null}::jsonb)`);
      row = {
        provider,
        provider_order_id: providerOrderId,
        amount_paise: String(opts.amountPaise),
        raw: raw as PaymentRow["raw"],
      };
    }
    return row;
  });
  return handoffFor(row, opts.prefill);
}

/**
 * Asks Cashfree whether an order was paid and, if so, marks ours paid (idempotent). Used when checkout closes,
 * when the customer returns from a redirect, and when the order page is opened while payment is pending.
 * The webhook does the same from the other side.
 */
export async function settleCashfreeOrder(
  db: Db,
  opts: { orderId: string; providerOrderId: string },
): Promise<{ paid: boolean }> {
  const own = await db.execute<{ amount_paise: string; status: string }>(sql`
    select amount_paise, status from payments where order_id = ${opts.orderId} and provider = 'cashfree' and provider_order_id = ${opts.providerOrderId}`);
  const row = own.rows[0];
  if (!row) return { paid: false };
  if (row.status === "captured") return { paid: true };
  if (!cashfreeEnabled) return { paid: false };
  const order = await getCashfreeOrder(opts.providerOrderId);
  if (order.order_status !== "PAID") return { paid: false };
  if (toPaise(order.order_amount) !== Number(row.amount_paise) || order.order_currency !== "INR") {
    throw new Error(`Cashfree order ${opts.providerOrderId} amount mismatch`);
  }
  const payments = await getCashfreeOrderPayments(opts.providerOrderId);
  const pay = payments.find((p) => p.payment_status === "SUCCESS");
  if (!pay) return { paid: false };
  const confirmed = await db.transaction((tx) =>
    markOrderPaid(tx, {
      orderId: opts.orderId,
      providerOrderId: opts.providerOrderId,
      providerPaymentId: String(pay.cf_payment_id),
      method: pay.payment_group ?? null,
      raw: pay,
    }),
  );
  await notifySellerOrdersConfirmed(db, confirmed);
  return { paid: true };
}
