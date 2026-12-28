import { createHmac, randomBytes, randomInt } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import type { Quote } from "@toumun/contracts";
import { app } from "../src/app";
import { db } from "../src/db";
import { expireUnpaidOrders, sendPendingRefunds } from "../src/jobs";
import {
  expectBooksAndStockConsistent,
  idemKey,
  newCustomer,
  ok,
  place,
  q,
  sellerOrderStatus,
  shop,
  stock,
  type Customer,
} from "./helpers";

// Failed payments give their offer-code use back at once; a retry or a late success re-claims it or is refunded.
// vitest.config.ts: no Cashfree keys (simulator checkout), CASHFREE_WEBHOOK_SECRET = "test_webhook_secret".

const SECRET = "test_webhook_secret";

async function hook(event: Record<string, unknown>) {
  const body = JSON.stringify({ event_time: new Date().toISOString(), ...event });
  const ts = String(Date.now());
  const sig = createHmac("sha256", SECRET).update(ts + body).digest("base64");
  const r = await app.request("/webhooks/cashfree", {
    method: "POST",
    headers: { "content-type": "application/json", "x-webhook-timestamp": ts, "x-webhook-signature": sig },
    body,
  });
  expect(r.status).toBe(200);
}

const failed = (cfOrderId: string, amountPaise: number, type = "PAYMENT_FAILED_WEBHOOK") =>
  hook({
    type,
    data: {
      order: { order_id: cfOrderId },
      payment: {
        cf_payment_id: randomInt(1e8, 1e9),
        payment_status: type === "PAYMENT_FAILED_WEBHOOK" ? "FAILED" : "USER_DROPPED",
        payment_amount: amountPaise / 100,
        payment_message: type === "PAYMENT_FAILED_WEBHOOK" ? "Bank declined" : null,
      },
    },
  });

const success = (cfOrderId: string, amountPaise: number) =>
  hook({
    type: "PAYMENT_SUCCESS_WEBHOOK",
    data: {
      order: { order_id: cfOrderId, order_amount: amountPaise / 100, order_currency: "INR" },
      payment: {
        cf_payment_id: randomInt(1e8, 1e9),
        payment_status: "SUCCESS",
        payment_amount: amountPaise / 100,
        payment_currency: "INR",
        payment_group: "upi",
      },
    },
  });

/** A platform coupon with exactly one use in all. */
async function oneUseCoupon(): Promise<string> {
  const code = `ONE${randomBytes(3).toString("hex").toUpperCase()}`;
  await q(
    `insert into coupons (code, title, type, value, min_order_paise, funded_by, limit_per_user, limit_total)
     values ($1, 'One use only', 'flat', 1000, 0, 'platform', 5, 1)`,
    [code],
  );
  return code;
}

const quote = (c: Customer, lines: { variantId: string; qty: number }[], couponCode: string) =>
  ok<Quote>("checkout.quote", { lines, paymentMethod: "online", addressId: c.addressId, couponCode }, c.token);

const orderRow = async (id: string) =>
  (await q<{ payment_status: string }>(`select payment_status from orders where id = $1`, [id]))[0]!.payment_status;

async function line() {
  const s = await shop(103);
  const v = s.variants.find((x) => x.onHand - x.reserved >= 4) ?? s.variants[0]!;
  return [{ variantId: v.id, qty: 1 }];
}

/** Turns the order's simulator payment into a Cashfree one, as if keys had been set at checkout. */
async function asCashfree(orderId: string) {
  const cf = `NK_fail_${randomBytes(4).toString("hex")}`;
  await q(`update payments set provider = 'cashfree', provider_order_id = $2 where order_id = $1 and status = 'created'`, [orderId, cf]);
  return cf;
}

describe("a failed payment gives the offer-code use back at once", () => {
  afterAll(expectBooksAndStockConsistent);

  it("simulator decline: order 'failed', code free for someone else now, items still held, Pay now offered", async () => {
    const lines = await line();
    const code = await oneUseCoupon();
    const [a, b] = [await newCustomer(), await newCustomer()];
    const before = await stock(lines[0]!.variantId);
    const key = idemKey();
    const input = { lines, paymentMethod: "online", addressId: a.addressId, couponCode: code, idempotencyKey: key };
    const placed = await ok<{ orderId: string; totalPaise: number }>("checkout.place", input, a.token);
    const sos = await q<{ id: string }>(`select id from seller_orders where order_id = $1`, [placed.orderId]);
    const o = { ...placed, sellerOrderIds: sos.map((x) => x.id) };
    expect((await quote(b, lines, code)).couponMessage).toBe("This code has been fully used.");

    expect(await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "failure" }, a.token)).toEqual({ paid: false });
    expect(await orderRow(o.orderId)).toBe("failed");
    // The use is back straight away, not after the 15-minute job.
    expect(await quote(b, lines, code)).toMatchObject({ couponCode: code, couponMessage: null });
    // The order keeps its items for the retry window and still offers "Pay now".
    expect(await sellerOrderStatus(o.sellerOrderIds[0]!)).toBe("payment_pending");
    expect((await stock(lines[0]!.variantId)).reserved).toBe(before.reserved + 1);
    const view = await ok<{ paymentStatus: string; paymentLabel: string; payment: { amountPaise: number } | null }>(
      "orders.get",
      { id: o.orderId },
      a.token,
    );
    expect(view).toMatchObject({ paymentStatus: "failed", paymentLabel: "Payment failed", payment: { amountPaise: o.totalPaise } });

    // A second decline changes nothing.
    await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "failure" }, a.token);
    expect(await orderRow(o.orderId)).toBe("failed");

    // Placing again with the same key (double tap after the failure) hands back the same open payment.
    const again = await ok<{ orderId: string; payment: { amountPaise: number } | null }>("checkout.place", input, a.token);
    expect(again).toMatchObject({ orderId: o.orderId, payment: { amountPaise: o.totalPaise } });
    expect(await q(`select 1 from payments where order_id = $1`, [o.orderId])).toHaveLength(1);

    // Retry succeeds while the code is still free: honoured, and the code is used again.
    expect(await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "success" }, a.token)).toEqual({ paid: true });
    expect(await orderRow(o.orderId)).toBe("paid");
    expect(await sellerOrderStatus(o.sellerOrderIds[0]!)).toBe("confirmed");
    expect((await quote(b, lines, code)).couponMessage).toBe("This code has been fully used.");
    expect(await q(`select 1 from refunds where seller_order_id = $1`, [o.sellerOrderIds[0]])).toHaveLength(0);
  });

  it("a retry after the code was taken by someone else is cancelled and refunded in full, never kept", async () => {
    const lines = await line();
    const code = await oneUseCoupon();
    const [a, b] = [await newCustomer(), await newCustomer()];
    const before = await stock(lines[0]!.variantId);
    const oa = await place(a, lines, "online", { couponCode: code });
    await ok("checkout.simulatePayment", { orderId: oa.orderId, outcome: "failure" }, a.token);
    // b takes the last use and pays.
    const ob = await place(b, lines, "online", { couponCode: code });
    await ok("checkout.simulatePayment", { orderId: ob.orderId, outcome: "success" }, b.token);

    // a's money arrives anyway (retry in the same payment window).
    expect(await ok("checkout.simulatePayment", { orderId: oa.orderId, outcome: "success" }, a.token)).toEqual({ paid: true });
    expect(await sellerOrderStatus(oa.sellerOrderIds[0]!)).toBe("cancelled");
    const refunds = await q<{ amount_paise: string; status: string }>(`select amount_paise, status from refunds where seller_order_id = $1`, [
      oa.sellerOrderIds[0],
    ]);
    expect(refunds).toEqual([{ amount_paise: String(oa.totalPaise), status: "pending" }]);
    // Only b's use counts; a's items went back on the shelf (b's are still held).
    expect(
      await q(
        `select count(*)::int as n from coupon_redemptions r join orders o on o.id = r.order_id join coupons c on c.id = r.coupon_id
         where c.code = $1 and o.payment_status = 'paid' and exists (select 1 from seller_orders so where so.order_id = o.id and so.status <> 'cancelled')`,
        [code],
      ),
    ).toEqual([{ n: 1 }]);
    expect((await stock(lines[0]!.variantId)).reserved).toBe(before.reserved + 1);
    // The refund worker sends it like any other (the simulator answers at once).
    await sendPendingRefunds(db);
    expect(await q<{ status: string }>(`select status from refunds where seller_order_id = $1`, [oa.sellerOrderIds[0]])).toEqual([{ status: "processed" }]);
  });
});

describe("Cashfree failure webhooks, in any order with a success", () => {
  afterAll(expectBooksAndStockConsistent);

  it("PAYMENT_FAILED then a late SUCCESS: honoured once; a FAILED replayed after the success changes nothing", async () => {
    const lines = await line();
    const code = await oneUseCoupon();
    const c = await newCustomer();
    const o = await place(c, lines, "online", { couponCode: code });
    const cf = await asCashfree(o.orderId);

    await failed(cf, o.totalPaise);
    expect(await orderRow(o.orderId)).toBe("failed");
    expect(
      await q<{ status: string; failure_reason: string }>(`select status, failure_reason from payments where provider_order_id = $1`, [cf]),
    ).toEqual([{ status: "created", failure_reason: "Bank declined" }]);

    await success(cf, o.totalPaise);
    expect(await orderRow(o.orderId)).toBe("paid");
    expect(await sellerOrderStatus(o.sellerOrderIds[0]!)).toBe("confirmed");

    await failed(cf, o.totalPaise);
    await failed(cf, o.totalPaise, "PAYMENT_USER_DROPPED_WEBHOOK");
    expect(await orderRow(o.orderId)).toBe("paid");
    expect(await q<{ status: string }>(`select status from payments where provider_order_id = $1`, [cf])).toEqual([{ status: "captured" }]);
    expect(await q(`select 1 from refunds where seller_order_id = $1`, [o.sellerOrderIds[0]])).toHaveLength(0);
    expect(await q(`select 1 from journal_entries where kind = 'capture' and ref_id = $1`, [o.sellerOrderIds[0]])).toHaveLength(1);
  });

  it("PAYMENT_USER_DROPPED marks the order failed with a plain reason", async () => {
    const c = await newCustomer();
    const o = await place(c, await line(), "online");
    const cf = await asCashfree(o.orderId);
    await failed(cf, o.totalPaise, "PAYMENT_USER_DROPPED_WEBHOOK");
    expect(await orderRow(o.orderId)).toBe("failed");
    expect(await q<{ failure_reason: string }>(`select failure_reason from payments where provider_order_id = $1`, [cf])).toEqual([
      { failure_reason: "Payment window closed" },
    ]);
  });

  it("after a failure the 15-minute job still cancels the order and gives the stock back; a later FAILED is a no-op", async () => {
    const lines = await line();
    const before = await stock(lines[0]!.variantId);
    const c = await newCustomer();
    const o = await place(c, lines, "online");
    const cf = await asCashfree(o.orderId);
    await failed(cf, o.totalPaise);
    await q(`update seller_orders set created_at = now() - interval '16 minutes' where order_id = $1`, [o.orderId]);
    expect(await expireUnpaidOrders(db)).toBeGreaterThanOrEqual(1);
    expect(await sellerOrderStatus(o.sellerOrderIds[0]!)).toBe("cancelled");
    expect((await stock(lines[0]!.variantId)).reserved).toBe(before.reserved);
    await failed(cf, o.totalPaise, "PAYMENT_USER_DROPPED_WEBHOOK");
    expect(await q<{ status: string }>(`select status from payments where provider_order_id = $1`, [cf])).toEqual([{ status: "failed" }]);
    const view = await ok<{ payment: unknown }>("orders.get", { id: o.orderId }, c.token);
    expect(view.payment).toBeNull();
  });

  it("a SUCCESS that arrives after the order was cancelled is refunded automatically, once", async () => {
    const lines = await line();
    const c = await newCustomer();
    const o = await place(c, lines, "online");
    const cf = await asCashfree(o.orderId);
    await q(`update seller_orders set created_at = now() - interval '16 minutes' where order_id = $1`, [o.orderId]);
    await expireUnpaidOrders(db);
    expect(await sellerOrderStatus(o.sellerOrderIds[0]!)).toBe("cancelled");

    await success(cf, o.totalPaise);
    await success(cf, o.totalPaise); // a second delivery of a different event id for the same payment changes nothing
    expect(await sellerOrderStatus(o.sellerOrderIds[0]!)).toBe("cancelled");
    expect(
      await q<{ amount_paise: string; status: string; reason: string }>(`select amount_paise, status, reason from refunds where seller_order_id = $1`, [
        o.sellerOrderIds[0],
      ]),
    ).toEqual([{ amount_paise: String(o.totalPaise), status: "pending", reason: "Payment arrived after the order was cancelled" }]);
    expect(await q(`select 1 from journal_entries where kind = 'capture' and ref_id = $1`, [o.sellerOrderIds[0]])).toHaveLength(1);
    expect(await orderRow(o.orderId)).toBe("paid");
  });
});

