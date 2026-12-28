import { createHmac } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import type { OrderStatus } from "@toumun/domain";
import { app } from "../src/app";
import { db } from "../src/db";
import { env } from "../src/env";
import { sendLowStockAlerts } from "../src/lib/low-stock";
import { transitionSellerOrder } from "../src/modules/orders/service";
import { deliveryOtp } from "../src/modules/orders/service";
import { msg91Receipts, whatsappReceipts } from "../src/modules/messaging/delivery-webhooks";
import { drainQueuedNotifications, expectError, newCustomer, ok, place, q, rpc, shop } from "./helpers";

type Prefs = {
  audience: string;
  topics: {
    topic: string;
    locked: boolean;
    channels: { channel: string; enabled: boolean; available: boolean }[];
  }[];
};

async function move(so: string, ...steps: OrderStatus[]) {
  for (const to of steps)
    await db.transaction((tx) =>
      transitionSellerOrder(tx, { sellerOrderId: so, to, actor: "admin", actorId: null }),
    );
}

const rows = (userId: string, templateCode: string) =>
  q<{
    id: string;
    channel: string;
    status: string;
    body: string;
    send_after: Date | null;
    meta: Record<string, unknown> | null;
  }>(
    `select id, channel, status, body, send_after, meta from notifications where user_id = $1 and template_code = $2 order by channel`,
    [userId, templateCode],
  );

function signWa(body: string, secret = "test_whatsapp_app_secret") {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

afterAll(async () => {
  await q(`update feature_flags set enabled = false where key = 'whatsapp_order_updates'`);
});

describe("notification preferences (P6)", () => {
  it("lists topics per audience, stores switches, and refuses to switch off locked ones", async () => {
    const c = await newCustomer();
    const prefs = await ok<Prefs>("notifications.preferences", { audience: "customer" }, c.token);
    expect(prefs.topics.map((t) => t.topic)).toEqual([
      "order_updates",
      "delivery",
      "payments",
      "alerts",
    ]);
    const delivery = prefs.topics.find((t) => t.topic === "delivery")!;
    expect(delivery.locked).toBe(true);
    // No email on a phone sign-up: shown, but not available.
    expect(prefs.topics[0]!.channels.find((x) => x.channel === "email")).toMatchObject({
      enabled: true,
      available: false,
    });
    expect(prefs.topics[0]!.channels.find((x) => x.channel === "sms")).toMatchObject({
      available: true,
    });

    const after = await ok<Prefs>(
      "notifications.setPreference",
      { audience: "customer", topic: "order_updates", channel: "push", enabled: false },
      c.token,
    );
    expect(after.topics[0]!.channels.find((x) => x.channel === "push")!.enabled).toBe(false);

    expectError(
      await rpc(
        "notifications.setPreference",
        { audience: "customer", topic: "delivery", channel: "sms", enabled: false },
        c.token,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc(
        "notifications.setPreference",
        { audience: "customer", topic: "alerts", channel: "sms", enabled: false },
        c.token,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc(
        "notifications.setPreference",
        { audience: "customer", topic: "seller_orders", channel: "email", enabled: false },
        c.token,
      ),
      "BAD_REQUEST",
    );

    const s = await shop(104);
    const seller = await ok<Prefs>("notifications.preferences", { audience: "seller" }, s.token);
    expect(seller.topics.map((t) => t.topic)).toEqual([
      "seller_orders",
      "seller_stock",
      "seller_account",
      "seller_payouts",
    ]);
  });

  it("a switched-off email is not queued, and the old settings field follows the grid", async () => {
    const s = await shop(104);
    const v = s.variants.find((x) => x.available >= 3)!;
    const c = await newCustomer();
    await ok("account.updateSettings", { email: `prefs-${Date.now()}@example.com` }, c.token);
    await ok("account.updateSettings", { emailOrderUpdates: false }, c.token);
    const grid = await ok<Prefs>("notifications.preferences", { audience: "customer" }, c.token);
    expect(grid.topics[0]!.channels.find((x) => x.channel === "email")).toMatchObject({
      enabled: false,
      available: true,
    });

    const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    await ok("seller.orderAction", { id: o.sellerOrderIds[0], action: "accept" }, s.token);
    const accepted = await rows(c.userId, "order.accepted");
    expect(accepted.map((r) => r.channel)).toEqual(["inapp"]);
    // Plain order updates never go by SMS.
    expect(accepted.some((r) => r.channel === "sms")).toBe(false);
  });
});

describe("customer and seller messages through the ChannelRouter (P5, P7, P16)", () => {
  it("out for delivery queues an SMS with the delivery code added only at send time; delivered tells the shop and emails the invoice", async () => {
    const s = await shop(104);
    const v = s.variants.find((x) => x.available >= 3)!;
    const c = await newCustomer();
    await ok("account.updateSettings", { email: `ofd-${Date.now()}@example.com` }, c.token);
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    const so = o.sellerOrderIds[0]!;
    // Even with every switch off, the delivery code still goes out.
    for (const channel of ["email", "sms", "push"])
      await ok(
        "notifications.setPreference",
        { audience: "customer", topic: "order_updates", channel, enabled: false },
        c.token,
      );
    await move(so, "accepted", "packed", "ready_for_pickup", "out_for_delivery");

    const ofd = await rows(c.userId, "order.out_for_delivery");
    expect(ofd.map((r) => r.channel).sort()).toEqual(["email", "inapp", "sms"]);
    const code = deliveryOtp(so);
    for (const r of ofd) expect(r.body).not.toContain(code);
    expect(ofd.find((r) => r.channel === "sms")!.meta).toMatchObject({
      deliveryCodeFor: so,
      sms: { kind: "delivery_code", vars: { orderNo: expect.any(String) } },
    });
    expect(ofd.find((r) => r.channel === "sms")!.send_after).toBeNull();

    await drainQueuedNotifications();
    const sent = await rows(c.userId, "order.out_for_delivery");
    expect(sent.filter((r) => r.channel !== "inapp").every((r) => r.status === "sent")).toBe(true);
    // The stored body still never holds the code.
    for (const r of sent) expect(r.body).not.toContain(`code is ${code}`);

    await move(so, "delivered");
    // Delivered: switched off by the customer for SMS and email (order_updates), so only the list.
    expect((await rows(c.userId, "order.delivered")).map((r) => r.channel)).toEqual(["inapp"]);
    // The invoice email is a payments message: always sent, with the order's id for the PDF.
    const inv = await rows(c.userId, "order.invoice");
    expect(inv.map((r) => r.channel)).toEqual(["email", "inapp"]);
    expect(inv.find((r) => r.channel === "email")!.meta).toMatchObject({ invoiceFor: so });
    const [owner] = await q<{ owner_user_id: string }>(
      `select owner_user_id from sellers where id = $1`,
      [s.sellerId],
    );
    expect(
      (await rows(owner!.owner_user_id, "seller.order_delivered")).some(
        (r) => r.channel === "inapp",
      ),
    ).toBe(true);
    await drainQueuedNotifications();
    expect((await rows(c.userId, "order.invoice")).find((r) => r.channel === "email")!.status).toBe(
      "sent",
    );
  });

  it("with WhatsApp on, the delivered SMS waits for the receipt and is skipped once WhatsApp is delivered", async () => {
    await q(
      `insert into feature_flags (key, enabled) values ('whatsapp_order_updates', true) on conflict (key) do update set enabled = true`,
    );
    const s = await shop(104);
    const v = s.variants.find((x) => x.available >= 3)!;
    const c = await newCustomer();
    await ok("account.updateSettings", { whatsappOrderUpdates: true }, c.token);
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    const so = o.sellerOrderIds[0]!;
    await move(so, "accepted", "packed", "ready_for_pickup", "out_for_delivery", "delivered");

    const d = await rows(c.userId, "order.delivered");
    const wa = d.find((r) => r.channel === "whatsapp")!;
    const sms = d.find((r) => r.channel === "sms")!;
    expect(sms.meta).toMatchObject({ fallbackOf: wa.id });
    expect(sms.send_after!.getTime()).toBeGreaterThan(Date.now() + 60_000);

    // Not due yet: the worker leaves it queued.
    await drainQueuedNotifications();
    expect(
      (await q<{ status: string }>(`select status from notifications where id = $1`, [sms.id]))[0]!
        .status,
    ).toBe("queued");

    // Meta reports the WhatsApp copy delivered.
    const wamid = `wamid.test-${Date.now()}`;
    await q(`update notifications set provider_message_id = $2 where id = $1`, [wa.id, wamid]);
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [
                  {
                    id: wamid,
                    status: "delivered",
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    recipient_id: "910000000000",
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const res = await app.request("/webhooks/whatsapp", {
      method: "POST",
      headers: { "content-type": "application/json", "x-hub-signature-256": signWa(body) },
      body,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ updated: 1 });

    await q(`update notifications set send_after = now() - interval '1 second' where id = $1`, [
      sms.id,
    ]);
    await drainQueuedNotifications();
    expect(
      (await q<{ status: string }>(`select status from notifications where id = $1`, [sms.id]))[0]!
        .status,
    ).toBe("skipped");
    await q(`update feature_flags set enabled = false where key = 'whatsapp_order_updates'`);
  });

  it("low-stock digest goes to the shop owner at most once per 12 hours", async () => {
    const s = await shop(105);
    const v = s.variants[0]!;
    const [inv] = await q<{ on_hand: number; low_stock_at: number }>(
      `select on_hand, low_stock_at from inventory where variant_id = $1`,
      [v.id],
    );
    const [owner] = await q<{ owner_user_id: string }>(
      `select owner_user_id from sellers where id = $1`,
      [s.sellerId],
    );
    await q(`delete from notifications where user_id = $1 and template_code = 'seller.low_stock'`, [
      owner!.owner_user_id,
    ]);
    await q(`update inventory set on_hand = reserved + 1, low_stock_at = 3 where variant_id = $1`, [
      v.id,
    ]);
    try {
      await sendLowStockAlerts(db);
      const first = await rows(owner!.owner_user_id, "seller.low_stock");
      expect(first.filter((r) => r.channel === "inapp")).toHaveLength(1);
      expect(first.some((r) => r.channel === "sms")).toBe(false);
      await sendLowStockAlerts(db);
      expect(
        (await rows(owner!.owner_user_id, "seller.low_stock")).filter((r) => r.channel === "inapp"),
      ).toHaveLength(1);
    } finally {
      await q(`update inventory set on_hand = $2, low_stock_at = $3 where variant_id = $1`, [
        v.id,
        inv!.on_hand,
        inv!.low_stock_at,
      ]);
    }
  });
});

describe("delivery-receipt webhooks (P3)", () => {
  async function smsRow(requestId: string) {
    const c = await newCustomer();
    const [r] = await q<{ id: string }>(
      `insert into notifications (user_id, channel, template_code, title, body, status, provider_message_id, delivery_status)
       values ($1, 'sms', 'test.sms', 't', 'b', 'sent', $2, 'sent') returning id`,
      [c.userId, requestId],
    );
    return r!.id;
  }
  const status = async (id: string) =>
    (
      await q<{ delivery_status: string | null; delivered_at: Date | null }>(
        `select delivery_status, delivered_at from notifications where id = $1`,
        [id],
      )
    )[0]!;

  it("MSG91: checks the secret, updates by request id, ignores repeats and never moves backwards", async () => {
    const rid = `req${Date.now()}`;
    const id = await smsRow(rid);
    const report = JSON.stringify({
      data: [{ requestId: rid, report: [{ status: "1", number: "910000000000" }] }],
    });
    const bad = await app.request("/webhooks/msg91?secret=wrong", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: report,
    });
    expect(bad.status).toBe(401);
    expect((await status(id)).delivery_status).toBe("sent");

    const good = await app.request("/webhooks/msg91?secret=test_msg91_secret", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: report,
    });
    expect(good.status).toBe(200);
    expect(await good.json()).toMatchObject({ updated: 1 });
    const first = await status(id);
    expect(first.delivery_status).toBe("delivered");

    const again = await app.request("/webhooks/msg91", {
      method: "POST",
      headers: { "content-type": "application/json", "x-webhook-secret": "test_msg91_secret" },
      body: report,
    });
    expect(await again.json()).toMatchObject({ updated: 0 });
    const failed = JSON.stringify([{ requestId: rid, status: "FAILED" }]);
    await app.request("/webhooks/msg91?secret=test_msg91_secret", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: failed,
    });
    expect(await status(id)).toEqual(first);
  });

  it("MSG91 form-encoded reports and the parser's shapes", async () => {
    const rid = `req-form-${Date.now()}`;
    const id = await smsRow(rid);
    const form = new URLSearchParams({
      data: JSON.stringify([{ requestId: rid, report: [{ desc: "DELIVERED" }] }]),
    }).toString();
    const res = await app.request("/webhooks/msg91?secret=test_msg91_secret", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form,
    });
    expect(res.status).toBe(200);
    expect((await status(id)).delivery_status).toBe("delivered");
    expect(msg91Receipts({ requestId: "a", status: "pending" })).toEqual([]);
    expect(msg91Receipts([{ request_id: "b", status: "16" }])).toEqual([
      { id: "b", status: "failed" },
    ]);
  });

  it("WhatsApp: verify handshake and signature check", async () => {
    const ok200 = await app.request(
      "/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=test_whatsapp_verify&hub.challenge=12345",
    );
    expect(ok200.status).toBe(200);
    expect(await ok200.text()).toBe("12345");
    expect(
      (
        await app.request(
          "/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1",
        )
      ).status,
    ).toBe(403);

    const body = JSON.stringify({ entry: [] });
    const bad = await app.request("/webhooks/whatsapp", {
      method: "POST",
      headers: { "x-hub-signature-256": signWa(body, "other") },
      body,
    });
    expect(bad.status).toBe(401);
    expect(
      whatsappReceipts({
        entry: [
          {
            changes: [
              { value: { statuses: [{ id: "x", status: "read", timestamp: "1700000000" }] } },
            ],
          },
        ],
      }),
    ).toEqual([{ id: "x", status: "read", at: new Date(1_700_000_000_000) }]);
  });

  it("answers 404 while their keys are blank", async () => {
    const saved = { m: env.MSG91_WEBHOOK_SECRET, a: env.WHATSAPP_APP_SECRET };
    try {
      (env as { MSG91_WEBHOOK_SECRET?: string }).MSG91_WEBHOOK_SECRET = undefined;
      (env as { WHATSAPP_APP_SECRET?: string }).WHATSAPP_APP_SECRET = undefined;
      expect(
        (await app.request("/webhooks/msg91?secret=", { method: "POST", body: "{}" })).status,
      ).toBe(404);
      expect((await app.request("/webhooks/whatsapp", { method: "POST", body: "{}" })).status).toBe(
        404,
      );
      expect((await app.request("/webhooks/whatsapp?hub.mode=subscribe")).status).toBe(404);
    } finally {
      (env as { MSG91_WEBHOOK_SECRET?: string }).MSG91_WEBHOOK_SECRET = saved.m;
      (env as { WHATSAPP_APP_SECRET?: string }).WHATSAPP_APP_SECRET = saved.a;
    }
  });
});
