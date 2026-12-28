import { createHmac, randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { verifyCashfreeWebhook, WEBHOOK_TOLERANCE_MS } from "../src/lib/cashfree";
import { env } from "../src/env";
import { expectBooksAndStockConsistent, newCustomer, ok, place, q, shop } from "./helpers";

// vitest.config.ts: no Cashfree keys (simulator checkout), CASHFREE_WEBHOOK_SECRET = "test_webhook_secret".
const SECRET = "test_webhook_secret";

function sign(body: string, ts = String(Date.now()), secret = SECRET) {
  return {
    ts,
    sig: createHmac("sha256", secret)
      .update(ts + body)
      .digest("base64"),
  };
}

async function post(body: string, headers?: { ts: string; sig: string }) {
  const h = headers ?? sign(body);
  return app.request("/webhooks/cashfree", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-webhook-timestamp": h.ts,
      "x-webhook-signature": h.sig,
    },
    body,
  });
}

/** An online order whose pending payment we turn into a Cashfree one, as if keys had been set at checkout. */
async function onlineOrder() {
  const s = await shop(101);
  const v = s.variants.find((x) => x.available >= 3)!;
  const c = await newCustomer();
  const o = await place(c, [{ variantId: v.id, qty: 1 }], "online");
  const cfOrderId = `NK_test_${randomBytes(4).toString("hex")}`;
  await q(
    `update payments set provider = 'cashfree', provider_order_id = $2 where order_id = $1 and status = 'created'`,
    [o.orderId, cfOrderId],
  );
  return { c, o, cfOrderId };
}

const success = (
  cfOrderId: string,
  amountPaise: number,
  cfPaymentId = Number(String(Date.now()).slice(-9)),
) =>
  JSON.stringify({
    data: {
      order: {
        order_id: cfOrderId,
        order_amount: amountPaise / 100,
        order_currency: "INR",
        order_tags: null,
      },
      payment: {
        cf_payment_id: cfPaymentId,
        payment_status: "SUCCESS",
        payment_amount: amountPaise / 100,
        payment_currency: "INR",
        payment_group: "upi",
      },
      customer_details: { customer_phone: "9999999999" },
    },
    event_time: new Date().toISOString(),
    type: "PAYMENT_SUCCESS_WEBHOOK",
  });

describe("Cashfree webhook signature", () => {
  it("accepts base64(HMAC-SHA256(timestamp + body)) with the secret", () => {
    const body = '{"type":"X"}';
    const { ts, sig } = sign(body);
    expect(verifyCashfreeWebhook(body, sig, ts)).toBe("ok");
    expect(verifyCashfreeWebhook(`${body} `, sig, ts)).toBe("invalid");
    expect(verifyCashfreeWebhook(body, sign(body, ts, "other").sig, ts)).toBe("invalid");
    expect(verifyCashfreeWebhook(body, "", ts)).toBe("invalid");
    expect(verifyCashfreeWebhook(body, sig, "")).toBe("invalid");
  });

  it("while a secret is being rotated, accepts the previous one too, and stops when it is removed", () => {
    const body = '{"type":"ROTATE"}';
    const old = sign(body, String(Date.now()), "previous_webhook_secret");
    expect(verifyCashfreeWebhook(body, old.sig, old.ts)).toBe("invalid");
    env.CASHFREE_WEBHOOK_SECRET_PREVIOUS = "previous_webhook_secret";
    try {
      expect(verifyCashfreeWebhook(body, old.sig, old.ts)).toBe("ok");
      const cur = sign(body);
      expect(verifyCashfreeWebhook(body, cur.sig, cur.ts)).toBe("ok");
      expect(verifyCashfreeWebhook(body, sign(body, cur.ts, "neither").sig, cur.ts)).toBe("invalid");
    } finally {
      env.CASHFREE_WEBHOOK_SECRET_PREVIOUS = undefined;
    }
    expect(verifyCashfreeWebhook(body, old.sig, old.ts)).toBe("invalid");
  });

  it("rejects a stale or future timestamp even with a good signature", () => {
    const body = '{"type":"X"}';
    const old = String(Date.now() - WEBHOOK_TOLERANCE_MS - 60_000);
    expect(verifyCashfreeWebhook(body, sign(body, old).sig, old)).toBe("stale");
    const future = String(Date.now() + 10 * 60_000);
    expect(verifyCashfreeWebhook(body, sign(body, future).sig, future)).toBe("stale");
  });

  it("answers 401 for a bad signature and 400 for a stale one, and records nothing", async () => {
    const body = success("NK_nobody", 100);
    expect((await post(body, { ts: String(Date.now()), sig: "bm9wZQ==" })).status).toBe(401);
    const old = String(Date.now() - WEBHOOK_TOLERANCE_MS - 60_000);
    expect((await post(body, sign(body, old))).status).toBe(400);
    expect(
      await q(
        `select 1 from payment_webhook_events where payload->'data'->'order'->>'order_id' = 'NK_nobody'`,
      ),
    ).toHaveLength(0);
  });
});

describe("Cashfree webhook events", () => {
  afterAll(expectBooksAndStockConsistent);

  it("PAYMENT_SUCCESS marks the order paid once; a replay is a no-op", async () => {
    const { c, o, cfOrderId } = await onlineOrder();
    const body = success(cfOrderId, o.totalPaise);
    const r1 = await post(body);
    expect(r1.status).toBe(200);
    const [pay] = await q<{ status: string; method: string; provider_payment_id: string }>(
      `select status, method, provider_payment_id from payments where provider_order_id = $1`,
      [cfOrderId],
    );
    expect(pay).toMatchObject({ status: "captured", method: "upi" });
    const view = await ok<{ paymentStatus: string }>("orders.get", { id: o.orderId }, c.token);
    expect(view.paymentStatus).toBe("paid");

    // Same event again (Cashfree retries with a new timestamp): acknowledged, nothing applied twice.
    const r2 = await post(body, sign(body, String(Date.now() + 1000)));
    expect(await r2.json()).toMatchObject({ ok: true, duplicate: true });
    const captures = await q(
      `select 1 from journal_entries where kind = 'capture' and ref_id = any($1::uuid[])`,
      [o.sellerOrderIds],
    );
    expect(captures).toHaveLength(o.sellerOrderIds.length);
    expect(
      await q(
        `select 1 from payment_webhook_events where event_type = 'PAYMENT_SUCCESS_WEBHOOK' and payload->'data'->'order'->>'order_id' = $1`,
        [cfOrderId],
      ),
    ).toHaveLength(1);
  });

  it("ignores a success whose amount doesn't match the order", async () => {
    const { o, cfOrderId } = await onlineOrder();
    expect((await post(success(cfOrderId, o.totalPaise - 100))).status).toBe(200);
    const [pay] = await q<{ status: string }>(
      `select status from payments where provider_order_id = $1`,
      [cfOrderId],
    );
    expect(pay!.status).toBe("created");
  });

  it("PAYMENT_FAILED notes the reason and leaves the order unpaid", async () => {
    const { o, cfOrderId } = await onlineOrder();
    const body = JSON.stringify({
      data: {
        order: { order_id: cfOrderId },
        payment: {
          cf_payment_id: 77,
          payment_status: "FAILED",
          payment_amount: o.totalPaise / 100,
          payment_message: "Bank declined",
        },
      },
      type: "PAYMENT_FAILED_WEBHOOK",
    });
    expect((await post(body)).status).toBe(200);
    const [pay] = await q<{ status: string; failure_reason: string }>(
      `select status, failure_reason from payments where provider_order_id = $1`,
      [cfOrderId],
    );
    expect(pay).toEqual({ status: "created", failure_reason: "Bank declined" });
  });

  it("PAYMENT_LINK_EVENT (PAID) turns a cash order into a paid online order via applyPaymentLinkPaid", async () => {
    const s = await shop(101);
    const v = s.variants.find((x) => x.available >= 3)!;
    const c = await newCustomer();
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    const [so] = await q<{ total: string }>(
      `select sum(total_paise)::text as total from seller_orders where order_id = $1`,
      [o.orderId],
    );
    const amount = Number(so!.total);
    const linkId = `${o.orderNo}-1`;
    await q(
      `insert into payments (order_id, provider, provider_order_id, amount_paise, status, raw)
       values ($1, 'cashfree', $2, $3, 'created', jsonb_build_object('kind', 'payment_link', 'url', 'https://payments.cashfree.com/links/x', 'expiresAt', (now() + interval '1 day')::text))`,
      [o.orderId, linkId, amount],
    );
    const body = JSON.stringify({
      data: {
        link_id: linkId,
        link_status: "PAID",
        link_amount: amount / 100,
        link_amount_paid: amount / 100,
        link_currency: "INR",
        order: {
          order_id: `CFPay_${linkId}`,
          order_amount: amount / 100,
          transaction_id: Number(String(Date.now()).slice(-9)),
          transaction_status: "SUCCESS",
        },
      },
      type: "PAYMENT_LINK_EVENT",
      version: 1,
      event_time: new Date().toISOString(),
    });
    expect((await post(body)).status).toBe(200);
    const [order] = await q<{
      payment_method: string;
      payment_status: string;
      cod_fee_paise: string;
    }>(`select payment_method, payment_status, cod_fee_paise from orders where id = $1`, [
      o.orderId,
    ]);
    expect(order).toMatchObject({
      payment_method: "online",
      payment_status: "paid",
      cod_fee_paise: "0",
    });
    const [pay] = await q<{ status: string; cf_order: string }>(
      `select status, raw->'payment'->>'order_id' as cf_order from payments where provider_order_id = $1`,
      [linkId],
    );
    // The order behind the link is kept: refunds go against it.
    expect(pay).toEqual({ status: "captured", cf_order: `CFPay_${linkId}` });
    expect((await post(body, sign(body, String(Date.now() + 5)))).status).toBe(200);
  });
});
