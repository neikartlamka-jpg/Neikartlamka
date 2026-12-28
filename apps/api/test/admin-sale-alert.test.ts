import { createECDH, randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import type * as WebPushLib from "web-push";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../src/db";
import { env } from "../src/env";
import { clearMessageSettingsCache } from "../src/lib/message-settings";
import { notifySellerOrdersConfirmed } from "../src/lib/notify";
import {
  drainQueuedNotifications,
  expectBooksAndStockConsistent,
  expectError,
  newCustomer,
  ok,
  place,
  q,
  rpc,
  shop,
  signIn,
  type Shop,
} from "./helpers";

/**
 * AD1: the admin sale alert goes out ONCE per customer order (not once per shop sub-order), with the order
 * number, the order total, every shop and the payment method, on the existing bell, email and SMS channels,
 * plus browser push to staff who turned it on in the panel.
 */

const ADMIN_PHONE = "+919800000300";
const webpush = createRequire(import.meta.url)("web-push") as typeof WebPushLib;
const before = {
  alert: env.ADMIN_ALERT_EMAILS,
  pub: env.VAPID_PUBLIC_KEY,
  priv: env.VAPID_PRIVATE_KEY,
};

let admin: string;
let adminId: string;
let a: Shop;
let b: Shop;

/** The best-stocked line of a shop, so these orders never empty a shelf other files rely on. */
const line = (s: Shop) => [...s.variants].sort((x, y) => y.available - x.available)[0]!;

/** A browser subscription the way PushSubscription.toJSON() gives it (real key shapes, fake FCM endpoint). */
function browserSubscription(host = "fcm.googleapis.com") {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    endpoint: `https://${host}/fcm/send/test-${randomUUID()}`,
    expirationTime: null,
    keys: {
      p256dh: ecdh.getPublicKey().toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    },
  };
}

const saleRows = (orderId: string) =>
  q<{ user_id: string; channel: string; title: string; body: string; status: string }>(
    `select user_id, channel, title, body, status from notifications where template_code = 'admin.sale' and href = $1 order by channel`,
    [`/orders/${orderId}`],
  );

beforeAll(async () => {
  admin = await signIn(ADMIN_PHONE);
  adminId = (await ok<{ id: string }>("account.me", {}, admin)).id;
  [a, b] = [await shop(103), await shop(104)];
  env.ADMIN_ALERT_EMAILS = "sales-desk@example.com";
  await q(`delete from admin_alert_recipients`);
  clearMessageSettingsCache();
});

afterAll(async () => {
  env.ADMIN_ALERT_EMAILS = before.alert;
  env.VAPID_PUBLIC_KEY = before.pub;
  env.VAPID_PRIVATE_KEY = before.priv;
  clearMessageSettingsCache();
  await q(`delete from devices where app = 'admin'`);
  vi.restoreAllMocks();
  await expectBooksAndStockConsistent();
});

describe("admin sale alert (AD1)", () => {
  it("a two-shop COD order: one alert with order number, total, both shops and COD, on bell, email and SMS", async () => {
    const info = vi.spyOn(console, "info");
    const c = await newCustomer();
    const o = await place(
      c,
      [
        { variantId: line(a).id, qty: 1 },
        { variantId: line(b).id, qty: 1 },
      ],
      "cod",
    );
    expect(o.sellerOrderIds).toHaveLength(2);

    const rows = await saleRows(o.orderId);
    const bell = rows.filter((r) => r.channel === "inapp" && r.user_id === adminId);
    expect(bell).toHaveLength(1);
    const total = `₹${(o.totalPaise / 100).toLocaleString("en-IN", { minimumFractionDigits: o.totalPaise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
    expect(bell[0]!.title).toBe(`Sale: ${o.orderNo} · ${total}`);
    expect(bell[0]!.body).toContain(o.orderNo);
    expect(bell[0]!.body).toContain(total);
    expect(bell[0]!.body).toContain(a.name);
    expect(bell[0]!.body).toContain(b.name);
    expect(bell[0]!.body).toContain("Payment: Cash on delivery (COD)");

    // Everyone on "Who is told about each sale" (the owner by default; every admin while the list is empty) gets
    // one bell row; the extra alert address one email; each person with SMS on one SMS, queued for the worker
    // (phase2plan.md 4.13, admin-notifications.test.ts covers the per-person channels).
    const listed = await q<{ user_id: string; phone_number: string | null }>(
      `select r.user_id, u.phone_number from sale_alert_recipients r join users u on u.id = r.user_id where r.sms`,
    );
    const people = listed.length
      ? listed
      : await q<{ user_id: string; phone_number: string | null }>(
          `select id as user_id, phone_number from users where ',' || role || ',' like '%,admin,%' or ',' || role || ',' like '%,superadmin,%'`,
        );
    expect(rows.filter((r) => r.channel === "inapp").map((r) => r.user_id).sort()).toEqual(
      people.map((p) => p.user_id).sort(),
    );
    const printed = info.mock.calls.map((args) => String(args[0]));
    expect(
      printed.filter(
        (l) => l.startsWith("[email:dev] to=sales-desk@example.com") && l.includes(o.orderNo),
      ),
    ).toHaveLength(1);
    const sms = await q<{ user_id: string; status: string; vars: Record<string, string> }>(
      `select user_id, status, meta->'sms'->'vars' as vars from notifications where template_code = 'admin.sale' and channel = 'sms' and href = $1`,
      [`/orders/${o.orderId}`],
    );
    expect(sms.map((x) => x.user_id).sort()).toEqual(
      people.filter((p) => p.phone_number).map((p) => p.user_id).sort(),
    );
    expect(sms.every((x) => x.status === "queued" && x.vars.payment === "Cash on delivery (COD)")).toBe(true);
    expect(sms.every((x) => x.vars.orderNo === o.orderNo)).toBe(true);
    info.mockRestore();
  });

  it("an online order alerts once it is paid, names the method, and a repeated confirmation never alerts twice", async () => {
    const c = await newCustomer();
    const o = await place(
      c,
      [
        { variantId: line(a).id, qty: 1 },
        { variantId: line(b).id, qty: 1 },
      ],
      "online",
    );
    expect(await saleRows(o.orderId)).toHaveLength(0);

    await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "success" }, c.token);
    const once = (await saleRows(o.orderId)).filter((r) => r.user_id === adminId && r.channel === "inapp");
    expect(once).toHaveLength(1);
    expect(once[0]!.body).toContain("Payment: UPI.");

    // The webhook and the return page can both confirm the same payment.
    await notifySellerOrdersConfirmed(db, o.sellerOrderIds);
    await notifySellerOrdersConfirmed(db, [o.sellerOrderIds[1]!]);
    expect(
      (await saleRows(o.orderId)).filter((r) => r.user_id === adminId && r.channel === "inapp"),
    ).toHaveLength(1);
  });

  it("someone on the list who chose hourly or no email isn't emailed through the extra-address list", async () => {
    const [prev] = await q<{ email: string | null }>(`select email from users where id = $1`, [adminId]);
    const saved = await q<Record<string, unknown>>(`select * from sale_alert_recipients`);
    const mine = `alerts-${randomUUID().slice(0, 8)}@example.com`;
    try {
      await q(`update users set email = $2 where id = $1`, [adminId, mine]);
      await q(
        `insert into sale_alert_recipients (user_id, push, email, sms, whatsapp) values ($1, false, 'off', false, false)
         on conflict (user_id) do update set email = 'off', sms = false, push = false`,
        [adminId],
      );
      env.ADMIN_ALERT_EMAILS = `sales-desk@example.com,${mine.toUpperCase()}`;
      clearMessageSettingsCache();
      const info = vi.spyOn(console, "info");
      const o = await place(await newCustomer(), [{ variantId: line(a).id, qty: 1 }], "cod");
      const printed = info.mock.calls.map((args) => String(args[0])).filter((l) => l.includes(o.orderNo));
      expect(printed.filter((l) => l.toLowerCase().startsWith(`[email:dev] to=${mine}`))).toHaveLength(0);
      expect(printed.filter((l) => l.startsWith("[email:dev] to=sales-desk@example.com"))).toHaveLength(1);
      // Still on the bell: the bell and the Sales feed are always on.
      expect((await saleRows(o.orderId)).filter((r) => r.user_id === adminId).map((r) => r.channel)).toEqual(["inapp"]);
      info.mockRestore();
    } finally {
      env.ADMIN_ALERT_EMAILS = "sales-desk@example.com";
      clearMessageSettingsCache();
      await q(`update users set email = $2 where id = $1`, [adminId, prev?.email ?? null]);
      await q(`delete from sale_alert_recipients where user_id = $1`, [adminId]);
      for (const r of saved.filter((x) => x.user_id === adminId))
        await q(
          `insert into sale_alert_recipients (user_id, push, email, sms, whatsapp, created_by) values ($1, $2, $3, $4, $5, $6)`,
          [r.user_id, r.push, r.email, r.sms, r.whatsapp, r.created_by],
        );
    }
  });
});

describe("admin browser push (AD1)", () => {
  it("is off until VAPID keys are set, and only admins can turn it on, for real push services only", async () => {
    env.VAPID_PUBLIC_KEY = "";
    env.VAPID_PRIVATE_KEY = "";
    expect(await ok("admin.webPushKey", {}, admin)).toEqual({ publicKey: null });
    expectError(await rpc("admin.webPushSubscribe", browserSubscription(), admin), "BAD_REQUEST");

    const keys = webpush.generateVAPIDKeys();
    env.VAPID_PUBLIC_KEY = keys.publicKey;
    env.VAPID_PRIVATE_KEY = keys.privateKey;
    expect(await ok("admin.webPushKey", {}, admin)).toEqual({ publicKey: keys.publicKey });

    const c = await newCustomer();
    expectError(await rpc("admin.webPushKey", {}, c.token), "FORBIDDEN");
    expectError(await rpc("admin.webPushSubscribe", browserSubscription(), c.token), "FORBIDDEN");
    // Never a URL someone typed in: only a browser push service is ever called.
    expectError(
      await rpc("admin.webPushSubscribe", browserSubscription("attacker.example.com"), admin),
      "BAD_REQUEST",
    );
    expectError(
      await rpc(
        "admin.webPushSubscribe",
        { ...browserSubscription(), keys: { p256dh: "x", auth: "y" } },
        admin,
      ),
      "BAD_REQUEST",
    );
  });

  it("queues one push per order for admins who turned it on; the worker sends it as web push", async () => {
    const keys = webpush.generateVAPIDKeys();
    env.VAPID_PUBLIC_KEY = keys.publicKey;
    env.VAPID_PRIVATE_KEY = keys.privateKey;
    const sub = browserSubscription();
    await ok("admin.webPushSubscribe", sub, admin);
    await ok("admin.webPushSubscribe", sub, admin);
    const saved = await q<{ user_id: string; platform: string; push_token: string }>(
      `select user_id, platform, push_token from devices where app = 'admin' and push_token like $1`,
      [`%${sub.endpoint}%`],
    );
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ user_id: adminId, platform: "web" });

    const c = await newCustomer();
    const o = await place(
      c,
      [
        { variantId: line(a).id, qty: 1 },
        { variantId: line(b).id, qty: 1 },
      ],
      "cod",
    );
    const pushes = (await saleRows(o.orderId)).filter((r) => r.channel === "push");
    expect(pushes.map((p) => p.user_id)).toEqual([adminId]);

    const info = vi.spyOn(console, "info");
    await drainQueuedNotifications();
    expect((await saleRows(o.orderId)).find((r) => r.channel === "push")?.status).toBe("sent");
    expect(
      info.mock.calls.some(
        (args) =>
          String(args[0]).startsWith("[webpush:test] 1 browser(s)") &&
          String(args[0]).includes(o.orderNo),
      ),
    ).toBe(true);
    info.mockRestore();

    // Turned off in this browser: nothing more is queued for it.
    await ok("admin.webPushUnsubscribe", { endpoint: sub.endpoint }, admin);
    expect(
      await q(`select 1 from devices where app = 'admin' and push_token like $1`, [
        `%${sub.endpoint}%`,
      ]),
    ).toHaveLength(0);
    const o2 = await place(await newCustomer(), [{ variantId: line(a).id, qty: 1 }], "cod");
    expect((await saleRows(o2.orderId)).filter((r) => r.channel === "push")).toHaveLength(0);
  });
});
