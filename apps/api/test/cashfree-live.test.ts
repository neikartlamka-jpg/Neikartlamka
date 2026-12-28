import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// This file runs the API as if Cashfree keys were set, with Cashfree itself replaced by a fetch mock.
// Set before src/env.ts is imported (vi.hoisted runs ahead of the imports below) and restored afterwards.
vi.hoisted(() => {
  process.env.CASHFREE_APP_ID = "TEST_APP_ID";
  process.env.CASHFREE_SECRET_KEY = "TEST_SECRET_KEY";
  process.env.CASHFREE_ENV = "sandbox";
});

import { db } from "../src/db";
import { sendPendingRefunds } from "../src/jobs";
import { CashfreeError, cashfreeEnabled, CASHFREE_PG_API_VERSION, createCashfreeOrder } from "../src/lib/cashfree";
import { paymentHandoff } from "../src/modules/payments/cashfree-order";
import { expectBooksAndStockConsistent, newCustomer, ok, place, q, rpc, shop } from "./helpers";

type Call = {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
};
const calls: Call[] = [];
/** Cashfree's state, as the mock sees it. */
const cfOrders = new Map<string, { amount: number; status: string; payments: unknown[] }>();

const realFetch = globalThis.fetch;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let refundSeq = 0;
let lastRefundId = 0;
vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith("https://sandbox.cashfree.com/")) return realFetch(input, init);
  const method = init?.method ?? "GET";
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
  calls.push({
    method,
    url,
    headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
    body,
  });
  const path = new URL(url).pathname;
  let m: RegExpMatchArray | null;
  if (method === "POST" && path === "/pg/orders") {
    const id = String(body!.order_id);
    // A reply of the wrong shape (no order_status, amount as text), for the "unsafe consumption" test.
    if (id.startsWith("BADSHAPE")) return json(200, { order_id: id, order_amount: "lots", payment_session_id: 42 });
    cfOrders.set(id, { amount: Number(body!.order_amount), status: "ACTIVE", payments: [] });
    return json(200, {
      cf_order_id: 1,
      order_id: id,
      order_amount: body!.order_amount,
      order_currency: "INR",
      order_status: "ACTIVE",
      payment_session_id: `session_${id}`,
    });
  }
  if (method === "GET" && (m = path.match(/^\/pg\/orders\/([^/]+)$/))) {
    const o = cfOrders.get(decodeURIComponent(m[1]!));
    if (!o) return json(404, { message: "order not found", code: "order_not_found" });
    return json(200, {
      cf_order_id: 1,
      order_id: m[1],
      order_amount: o.amount,
      order_currency: "INR",
      order_status: o.status,
      payment_session_id: "s",
    });
  }
  if (method === "GET" && (m = path.match(/^\/pg\/orders\/([^/]+)\/payments$/)))
    return json(200, cfOrders.get(decodeURIComponent(m[1]!))?.payments ?? []);
  if (method === "POST" && (m = path.match(/^\/pg\/orders\/([^/]+)\/refunds$/))) {
    // Unique like Cashfree's own ids: other test files' refunds can be sent from here too (shared database).
    lastRefundId = 9001 + refundSeq++;
    return json(200, {
      cf_refund_id: lastRefundId,
      refund_id: body!.refund_id,
      order_id: m[1],
      refund_status: "PENDING",
    });
  }
  if (method === "POST" && path === "/pg/links") {
    return json(200, {
      cf_link_id: 5,
      link_id: body!.link_id,
      link_url: `https://payments-test.cashfree.com/links/${String(body!.link_id)}`,
      link_status: "ACTIVE",
    });
  }
  return json(404, { message: `unmocked ${method} ${path}` });
});

/** Cashfree marks an order paid (what happens when the customer completes checkout). */
let paymentSeq = 0;
function payAtCashfree(orderId: string): string {
  const o = cfOrders.get(orderId)!;
  const id = `${Date.now()}${paymentSeq++}`;
  o.status = "PAID";
  o.payments = [
    {
      cf_payment_id: Number(id),
      order_id: orderId,
      payment_status: "SUCCESS",
      payment_amount: o.amount,
      payment_currency: "INR",
      payment_group: "upi",
    },
  ];
  return id;
}

type Handoff = {
  provider: string;
  mode: string | null;
  paymentSessionId: string | null;
  providerOrderId: string;
  amountPaise: number;
};

describe("checkout with Cashfree keys (Cashfree mocked)", () => {
  beforeEach(() => {
    calls.length = 0;
  });
  afterAll(async () => {
    delete process.env.CASHFREE_APP_ID;
    delete process.env.CASHFREE_SECRET_KEY;
    vi.restoreAllMocks();
    await expectBooksAndStockConsistent();
  });

  it("is switched on", () => expect(cashfreeEnabled).toBe(true));

  // phase3plan.md section 5, API10: a reply of the wrong shape is never acted on.
  it("refuses a Cashfree reply of the wrong shape (502 unexpected_reply)", async () => {
    const err = await createCashfreeOrder({
      orderId: `BADSHAPE_${Date.now()}`,
      amountPaise: 10_000,
      customer: { id: "u1", name: "Test", phone: "9800000000" },
      returnUrl: "http://localhost:3000/r",
      notifyUrl: null,
      expiresAt: new Date(Date.now() + 3_600_000),
      tags: {},
    }).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(CashfreeError);
    expect(err).toMatchObject({ status: 502, code: "unexpected_reply" });
  });

  it("two payment starts at the same moment open one Cashfree order, and both get it", async () => {
    const s = await shop(101);
    const v = s.variants.find((x) => x.available >= 2)!;
    const c = await newCustomer();
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "online");
    // The first payment is abandoned, so the next start must make a new Cashfree order.
    await q(`update payments set status = 'failed' where order_id = $1`, [o.orderId]);
    calls.length = 0;
    const [no] = await q<{ order_no: string }>(`select order_no from orders where id = $1`, [o.orderId]);
    const opts = { orderId: o.orderId, orderNo: no!.order_no, userId: c.userId, amountPaise: o.totalPaise, prefill: { name: "Test Customer", contact: c.phone } };
    const [x, y] = await Promise.all([paymentHandoff(db, opts), paymentHandoff(db, opts)]);
    expect(calls.filter((k) => k.method === "POST" && k.url.endsWith("/pg/orders"))).toHaveLength(1);
    expect(x.providerOrderId).toBe(y.providerOrderId);
    expect(await q(`select count(*)::int as n from payments where order_id = $1 and status = 'created'`, [o.orderId])).toEqual([{ n: 1 }]);
  });

  it("place → Cashfree order with a payment session; confirm asks Cashfree; refund goes to Cashfree", async () => {
    const s = await shop(101);
    const v = s.variants.find((x) => x.available >= 3)!;
    const c = await newCustomer();
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "online");
    const h = (o as unknown as { payment: Handoff }).payment;
    expect(h).toMatchObject({ provider: "cashfree", mode: "sandbox", amountPaise: o.totalPaise });
    expect(h.paymentSessionId).toBe(`session_${h.providerOrderId}`);
    const create = calls.find((x) => x.url.endsWith("/pg/orders"))!;
    expect(create.headers).toMatchObject({
      "x-client-id": "TEST_APP_ID",
      "x-client-secret": "TEST_SECRET_KEY",
      "x-api-version": CASHFREE_PG_API_VERSION,
    });
    expect(create.body).toMatchObject({
      order_id: h.providerOrderId,
      order_amount: o.totalPaise / 100,
      order_currency: "INR",
    });
    expect((create.body!.customer_details as { customer_phone: string }).customer_phone).toMatch(
      /^\d{10}$/,
    );

    // Window closed before paying: not paid, nothing changes.
    expect(
      await ok(
        "checkout.confirmPayment",
        { orderId: o.orderId, providerOrderId: h.providerOrderId },
        c.token,
      ),
    ).toEqual({ paid: false });

    const cfPaymentId = payAtCashfree(h.providerOrderId);
    expect(
      await ok(
        "checkout.confirmPayment",
        { orderId: o.orderId, providerOrderId: h.providerOrderId },
        c.token,
      ),
    ).toEqual({ paid: true });
    const [pay] = await q<{ status: string; provider_payment_id: string }>(
      `select status, provider_payment_id from payments where provider_order_id = $1`,
      [h.providerOrderId],
    );
    expect(pay).toEqual({ status: "captured", provider_payment_id: cfPaymentId });

    // The customer cancels before the shop accepts: the refund goes to Cashfree against that order.
    await ok(
      "orders.cancel",
      { sellerOrderId: o.sellerOrderIds[0], reason: "Changed my mind" },
      c.token,
    );
    calls.length = 0;
    await sendPendingRefunds(db);
    const refund = calls.find((x) => x.url.includes(`/pg/orders/${h.providerOrderId}/refunds`))!;
    expect(refund).toBeDefined();
    expect(refund.body).toMatchObject({
      refund_amount: o.totalPaise / 100,
      refund_speed: "STANDARD",
    });
    expect(refund.body!.refund_id).toMatch(/^[a-f0-9]{32}$/);
    expect(refund.headers["x-idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
    const [rf] = await q<{ status: string; provider_refund_id: string }>(
      `select status, provider_refund_id from refunds where seller_order_id = $1`,
      [o.sellerOrderIds[0]],
    );
    expect(rf!.status).toBe("processed");
    expect(Number(rf!.provider_refund_id)).toBeGreaterThanOrEqual(9001);
    expect(Number(rf!.provider_refund_id)).toBeLessThanOrEqual(lastRefundId);
  });

  it("opening the order page after paying settles it even without a webhook", async () => {
    const s = await shop(101);
    const v = s.variants.find((x) => x.available >= 3)!;
    const c = await newCustomer();
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "online");
    const h = (o as unknown as { payment: Handoff }).payment;
    payAtCashfree(h.providerOrderId);
    const view = await ok<{ paymentStatus: string; payment: unknown }>(
      "orders.get",
      { id: o.orderId },
      c.token,
    );
    expect(view.paymentStatus).toBe("paid");
    expect(view.payment).toBeNull();
  });

  it("simulatePayment is refused once Cashfree is live", async () => {
    const s = await shop(101);
    const v = s.variants.find((x) => x.available >= 3)!;
    const c = await newCustomer();
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "online");
    const r = await rpc(
      "checkout.simulatePayment",
      { orderId: o.orderId, outcome: "success" },
      c.token,
    );
    expect(r.status).toBe(403);
  });

  it("Pay online instead: a cash order gets a Cashfree payment link (reused while valid)", async () => {
    const s = await shop(101);
    const v = s.variants.find((x) => x.available >= 3)!;
    const c = await newCustomer();
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    const view = await ok<{ payOnlineInstead: boolean }>("orders.get", { id: o.orderId }, c.token);
    expect(view.payOnlineInstead).toBe(true);
    const { url } = await ok<{ url: string }>("orders.payOnlineLink", { id: o.orderId }, c.token);
    expect(url).toMatch(/^https:\/\/payments-test\.cashfree\.com\/links\//);
    const link = calls.find((x) => x.url.endsWith("/pg/links"))!;
    expect(link.body).toMatchObject({
      link_id: `${o.orderNo}-1`.replace(/[^A-Za-z0-9_-]/g, "_"),
      link_currency: "INR",
      link_partial_payments: false,
    });
    calls.length = 0;
    expect(
      (await ok<{ url: string }>("orders.payOnlineLink", { id: o.orderId }, c.token)).url,
    ).toBe(url);
    expect(calls).toHaveLength(0);
  });
});
