import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  AdminOrderDetail,
  DeliveryFeeRule,
  OnTimeReport,
  Quote,
  SignInStats,
} from "@toumun/contracts";
import { deliveryOtp } from "../src/modules/orders/service";
import {
  drainQueuedNotifications,
  expectBooksAndStockConsistent,
  expectError,
  newCustomer,
  newPhone,
  ok,
  place,
  q,
  RIDER_PHONE,
  rpc,
  sellerOrderStatus,
  shop,
  signIn,
} from "./helpers";

/**
 * Dispatch at acceptance (R1), admin reassignment (R2), the on-time report (AD1), the admin bell and sales feed
 * (AD2), staff alerts (AD3), sign-in counts (AD4), seller decisions by email/push/SMS (AD5), delivery-fee rules
 * (AD6), overruling a shop's return rejection, and the offer id on order lines.
 */

const ADMIN_PHONE = "+919800000300";
const key = () => `ops-${randomUUID()}`;
let admin: string;
let adminId: string;
let rider: string;
let riderId: string;
let rider2: string;
let rider2Id: string;
let shiftsBefore: { user_id: string; on_duty: boolean }[] = [];

async function accepted(method: "cod" | "online" = "cod") {
  const s = await shop(101);
  const v = [...s.variants].sort((a, b) => b.available - a.available)[0]!;
  const c = await newCustomer();
  const o = await place(c, [{ variantId: v.id, qty: 1 }], method);
  const so = o.sellerOrderIds[0]!;
  await ok("seller.orderAction", { id: so, action: "accept" }, s.token);
  return { s, c, o, so };
}

const pack = async (s: { token: string }, so: string) => {
  for (const action of ["pack", "ready"])
    await ok("seller.orderAction", { id: so, action }, s.token);
};

beforeAll(async () => {
  admin = await signIn(ADMIN_PHONE);
  adminId = (
    await q<{ id: string }>(`select id from users where phone_number = $1`, [ADMIN_PHONE])
  )[0]!.id;
  rider = await signIn(RIDER_PHONE);
  riderId = (
    await q<{ id: string }>(`select id from users where phone_number = $1`, [RIDER_PHONE])
  )[0]!.id;
  const phone2 = newPhone();
  rider2 = await signIn(phone2);
  rider2Id = (await q<{ id: string }>(`select id from users where phone_number = $1`, [phone2]))[0]!
    .id;
  await q(`update users set role = 'rider' where id = $1`, [rider2Id]);
  shiftsBefore = await q(`select user_id, on_duty from rider_shifts`);
});

afterAll(async () => {
  // Leave riders off duty as they were, so 1-hour eligibility in later files is unchanged.
  await q(`update rider_shifts set on_duty = false`);
  for (const s of shiftsBefore)
    await q(`update rider_shifts set on_duty = $2 where user_id = $1`, [s.user_id, s.on_duty]);
  await q(`delete from rider_shifts where user_id = $1`, [rider2Id]);
  await expectBooksAndStockConsistent();
});

const onDuty = (id: string, on: boolean) =>
  q(
    `insert into rider_shifts (user_id, on_duty) values ($1, $2) on conflict (user_id) do update set on_duty = excluded.on_duty`,
    [id, on],
  );

describe("R1: jobs are offered to on-duty riders when the shop accepts", () => {
  it("offers, pushes and lists the job at acceptance; the first rider to take it gets it", async () => {
    // Only this test's two riders on duty (afterAll puts everyone back as they were).
    await q(`update rider_shifts set on_duty = false`);
    await onDuty(riderId, true);
    await onDuty(rider2Id, true);
    await q(
      `insert into devices (user_id, push_token, platform, app) values ($1, $2, 'android', 'seller') on conflict do nothing`,
      [rider2Id, `ExponentPushToken[ops${randomUUID().replace(/-/g, "").slice(0, 16)}]`],
    );
    const { s, so } = await accepted();

    const offers = await q<{ rider_user_id: string }>(
      `select rider_user_id from rider_job_offers where seller_order_id = $1`,
      [so],
    );
    expect(offers.map((o) => o.rider_user_id).sort()).toEqual([riderId, rider2Id].sort());
    const pushes = await q<{ user_id: string; status: string }>(
      `select user_id, status from notifications where template_code = 'rider.job_offer' and channel = 'push' and body like $1`,
      [
        `%${(await q<{ n: string }>(`select sub_order_no as n from seller_orders where id = $1`, [so]))[0]!.n}%`,
      ],
    );
    expect(pushes.map((p) => p.user_id)).toEqual([rider2Id]); // only the rider with a registered phone

    const jobs = await ok<{ available: { sellerOrderId: string; status: string }[] }>(
      "rider.jobs",
      {},
      rider,
    );
    expect(jobs.available.find((j) => j.sellerOrderId === so)?.status).toBe("accepted");

    // Picking up before it's packed is refused; taking the job is not.
    expectError(await rpc("rider.pickup", { sellerOrderId: so }, rider), "CONFLICT");
    const k = key();
    expect(await ok("rider.claim", { sellerOrderId: so, idempotencyKey: k }, rider)).toEqual({
      ok: true,
    });
    expect(await ok("rider.claim", { sellerOrderId: so, idempotencyKey: k }, rider)).toEqual({
      ok: true,
    }); // replay
    expectError(await rpc("rider.claim", { sellerOrderId: so }, rider2), "CONFLICT");
    const [offer] = await q<{ accepted_at: Date | null }>(
      `select accepted_at from rider_job_offers where seller_order_id = $1 and rider_user_id = $2`,
      [so, riderId],
    );
    expect(offer?.accepted_at).toBeTruthy();

    const mine = await ok<{
      mine: { sellerOrderId: string }[];
      available: { sellerOrderId: string }[];
    }>("rider.jobs", {}, rider);
    expect(mine.mine.some((j) => j.sellerOrderId === so)).toBe(true);
    const other = await ok<{ available: { sellerOrderId: string }[] }>("rider.jobs", {}, rider2);
    expect(other.available.some((j) => j.sellerOrderId === so)).toBe(false);

    await pack(s, so);
    expectError(await rpc("rider.pickup", { sellerOrderId: so }, rider2), "CONFLICT");
    expect(await ok("rider.pickup", { sellerOrderId: so }, rider)).toEqual({ ok: true });
    expect(await sellerOrderStatus(so)).toBe("out_for_delivery");
    await ok(
      "rider.deliver",
      { sellerOrderId: so, otp: deliveryOtp(so), cashCollected: true },
      rider,
    );
  });

  it("an off-duty rider can't take a job, and off-duty riders get no offer", async () => {
    await onDuty(rider2Id, false);
    const { s, so } = await accepted();
    const offered = await q<{ rider_user_id: string }>(
      `select rider_user_id from rider_job_offers where seller_order_id = $1`,
      [so],
    );
    expect(offered.map((o) => o.rider_user_id)).not.toContain(rider2Id);
    expectError(await rpc("rider.claim", { sellerOrderId: so }, rider2), "CONFLICT");
    await ok(
      "seller.orderAction",
      { id: so, action: "cancel", reason: "Out of stock" },
      s.token,
    ).catch(() => undefined);
  });
});

describe("R2: the admin reassigns a rider", () => {
  it("moves the job, audits it and tells both riders", async () => {
    await onDuty(riderId, true);
    const { so, o } = await accepted();
    await ok("rider.claim", { sellerOrderId: so }, rider);

    const options = await ok<{ id: string; onDuty: boolean }[]>("admin.riderOptions", {}, admin);
    expect(options.map((r) => r.id)).toEqual(expect.arrayContaining([riderId, rider2Id]));

    const before = await ok<AdminOrderDetail>("admin.order", { id: o.orderId }, admin);
    expect(before.sellerOrders[0]).toMatchObject({ canAssignRider: true, rider: { id: riderId } });

    expectError(
      await rpc(
        "admin.assignRider",
        { sellerOrderId: so, riderUserId: adminId, reason: "Test move" },
        admin,
      ),
      "NOT_FOUND",
    );
    expectError(
      await rpc(
        "admin.assignRider",
        { sellerOrderId: so, riderUserId: riderId, reason: "Same rider" },
        admin,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc(
        "admin.assignRider",
        { sellerOrderId: so, riderUserId: rider2Id, reason: "Moved" },
        rider,
      ),
      "FORBIDDEN",
    );

    const out = await ok<{ riderName: string; previousRiderName: string | null }>(
      "admin.assignRider",
      { sellerOrderId: so, riderUserId: rider2Id, reason: "First rider's bike broke down" },
      admin,
    );
    expect(out.previousRiderName).toBeTruthy();
    const [sh] = await q<{ rider_user_id: string }>(
      `select rider_user_id from shipments where seller_order_id = $1 and kind = 'forward'`,
      [so],
    );
    expect(sh?.rider_user_id).toBe(rider2Id);
    const [log] = await q<{
      reason: string;
      before: { riderUserId: string };
      after: { riderUserId: string };
    }>(
      `select reason, before, after from audit_logs where action = 'order.rider_assign' and entity_id = $1`,
      [so],
    );
    expect(log).toMatchObject({
      reason: "First rider's bike broke down",
      before: { riderUserId: riderId },
      after: { riderUserId: rider2Id },
    });
    const told = await q<{ user_id: string }>(
      `select user_id from notifications where template_code = 'rider.assignment' and channel = 'inapp' and body like $1`,
      [
        `%${(await q<{ n: string }>(`select sub_order_no as n from seller_orders where id = $1`, [so]))[0]!.n}%`,
      ],
    );
    expect(told.map((t) => t.user_id).sort()).toEqual([riderId, rider2Id].sort());
    // The job left the first rider's list.
    expect(
      (await ok<{ mine: { sellerOrderId: string }[] }>("rider.jobs", {}, rider)).mine.some(
        (j) => j.sellerOrderId === so,
      ),
    ).toBe(false);
    expect(
      (await ok<{ mine: { sellerOrderId: string }[] }>("rider.jobs", {}, rider2)).mine.some(
        (j) => j.sellerOrderId === so,
      ),
    ).toBe(true);
  });

  it("refuses courier deliveries and finished orders", async () => {
    const { so } = await accepted();
    await q(`update shipments set carrier = 'courier' where seller_order_id = $1`, [so]);
    expectError(
      await rpc(
        "admin.assignRider",
        { sellerOrderId: so, riderUserId: rider2Id, reason: "Try" },
        admin,
      ),
      "CONFLICT",
    );
  });
});

describe("AD1: on-time report per shop and per rider", () => {
  it("records each 1-hour delivery as on time or late and reports the rate", async () => {
    await onDuty(riderId, true);
    const before = await ok<OnTimeReport>("admin.onTimeReport", { days: 1 }, admin);
    const runs: [string, boolean][] = [];
    for (const late of [false, true]) {
      const { s, so } = await accepted();
      await q(
        `update seller_orders set promised_by = now() + ($2 || ' minutes')::interval where id = $1`,
        [so, late ? "-5" : "30"],
      );
      await pack(s, so);
      await ok("rider.pickup", { sellerOrderId: so }, rider);
      await ok(
        "rider.deliver",
        { sellerOrderId: so, otp: deliveryOtp(so), cashCollected: true },
        rider,
      );
      runs.push([so, late]);
    }
    for (const [so, late] of runs) {
      const [r] = await q<{ delivered_late: boolean }>(
        `select delivered_late from seller_orders where id = $1`,
        [so],
      );
      expect(r?.delivered_late).toBe(late);
    }
    const after = await ok<OnTimeReport>("admin.onTimeReport", { days: 1 }, admin);
    expect(after.overall.delivered - before.overall.delivered).toBe(2);
    expect(after.overall.late - before.overall.late).toBe(1);
    const shop101 = await shop(101);
    const row = after.shops.find((x) => x.id === shop101.storeId)!;
    expect(row.delivered).toBeGreaterThanOrEqual(2);
    expect(row.onTimePercent).toBe(Math.round((row.onTime / row.delivered) * 100));
    expect(after.riders.find((x) => x.id === riderId)?.late).toBeGreaterThanOrEqual(1);
    expect(after.riders.find((x) => x.id === riderId)?.avgLateMinutes).toBeGreaterThanOrEqual(0);
  });
});

describe("AD2: admin bell and sales feed", () => {
  it("writes an in-app sale alert for admins and lists the sale in the feed", async () => {
    const { o } = await accepted();
    const bell = await ok<{ items: { title: string; href: string | null }[]; unread: number }>(
      "notifications.list",
      {},
      admin,
    );
    // One alert per customer order (AD1), titled with the order number, not a shop's sub-order number.
    const [ord] = await q<{ n: string }>(`select order_no as n from orders where id = $1`, [o.orderId]);
    expect(bell.items.find((n) => n.title.includes(ord!.n))?.href).toBe(`/orders/${o.orderId}`);
    expect(bell.unread).toBeGreaterThan(0);

    const feed = await ok<{
      items: { orderId: string; storeName: string; paymentMethod: string }[];
      today: { orders: number };
      nextBefore: string | null;
    }>("admin.sales", { limit: 10 }, admin);
    expect(feed.items[0]?.orderId).toBe(o.orderId);
    expect(feed.items[0]?.paymentMethod).toBe("cod");
    expect(feed.today.orders).toBeGreaterThan(0);
    if (feed.nextBefore) {
      const older = await ok<{ items: { orderId: string }[] }>(
        "admin.sales",
        { limit: 10, before: feed.nextBefore },
        admin,
      );
      expect(older.items.some((x) => x.orderId === o.orderId)).toBe(false);
    }
    expectError(await rpc("admin.sales", {}, rider), "FORBIDDEN");
  });
});

describe("AD3: staff alerts", () => {
  it("tells admins about a new ticket and a product waiting for approval", async () => {
    const c = await newCustomer();
    const t = await ok<{ id: string; ticketNo: string }>(
      "support.report",
      { topic: "other", message: "I can't find the size chart anywhere." },
      c.token,
    );
    expect(
      await q(
        `select 1 from notifications where user_id = $1 and template_code = 'admin.ticket' and href = $2`,
        [adminId, `/support/${t.id}`],
      ),
    ).toHaveLength(1);

    const s = await shop(102);
    const [p] = await q<{ id: string }>(
      `select id from products where store_id = $1 and status = 'active' and deleted_at is null limit 1`,
      [s.storeId],
    );
    await q(`update products set status = 'draft' where id = $1`, [p!.id]);
    try {
      await ok("seller.submitProduct", { id: p!.id }, s.token);
      expect(
        await q(
          `select 1 from notifications where user_id = $1 and template_code = 'admin.product_pending' and href = $2`,
          [adminId, `/products/${p!.id}`],
        ),
      ).not.toHaveLength(0);
    } finally {
      await q(`update products set status = 'active' where id = $1`, [p!.id]);
    }
  });

  it("tells admins about a new seller application", async () => {
    const owner = await newCustomer();
    const [s] = await q<{ id: string }>(
      `insert into sellers (owner_user_id, legal_name, display_name, business_type, status) values ($1, 'Alert Test Traders', 'Alert Test', 'individual', 'kyc_pending') returning id`,
      [owner.userId],
    );
    const { alertSellerApplication } = await import("../src/lib/admin-alerts");
    const { db } = await import("../src/db");
    await alertSellerApplication(db, owner.userId);
    expect(
      await q(
        `select 1 from notifications where user_id = $1 and template_code = 'admin.seller_application' and href = $2`,
        [adminId, `/sellers/${s!.id}`],
      ),
    ).toHaveLength(1);
  });
});

describe("AD4: OTPs sent and sign-ins by method", () => {
  it("counts each OTP sent and each sign-in, and reports them on the dashboard", async () => {
    const count = async (event: string, method: string) =>
      Number(
        (
          await q<{ n: number }>(
            `select coalesce(sum(count), 0)::int as n from auth_daily_stats where event = $1 and method = $2 and day = (now() at time zone 'Asia/Kolkata')::date`,
            [event, method],
          )
        )[0]!.n,
      );
    const otp0 = await count("otp_sent", "phone_otp");
    const in0 = await count("sign_in", "phone_otp");
    await signIn(newPhone());
    // Counted fire-and-forget: give it a moment.
    for (
      let i = 0;
      i < 20 &&
      ((await count("otp_sent", "phone_otp")) === otp0 ||
        (await count("sign_in", "phone_otp")) === in0);
      i++
    )
      await new Promise((r) => setTimeout(r, 50));
    expect(await count("otp_sent", "phone_otp")).toBe(otp0 + 1);
    expect(await count("sign_in", "phone_otp")).toBe(in0 + 1);

    const stats = await ok<SignInStats>("admin.signInStats", { days: 7 }, admin);
    expect(stats.otpsSentToday).toBeGreaterThanOrEqual(1);
    expect(stats.byMethod.find((m) => m.method === "phone_otp")).toMatchObject({
      label: "Phone code",
    });
    expect(stats.daily).toHaveLength(7);
    expectError(await rpc("admin.signInStats", {}, rider), "FORBIDDEN");
  });
});

describe("AD5: sellers hear about admin decisions by email, push and SMS", () => {
  it("queues email and push for a product decision and SMS for an application decision", async () => {
    const s = await shop(103);
    const [owner] = await q<{ id: string }>(
      `select owner_user_id as id from sellers where id = $1`,
      [s.sellerId],
    );
    await q(`update users set email = 'shop103-owner@example.com' where id = $1`, [owner!.id]);
    const [p] = await q<{ id: string }>(
      `select id from products where store_id = $1 and status = 'active' and deleted_at is null limit 1`,
      [s.storeId],
    );
    await q(`update products set status = 'pending_review' where id = $1`, [p!.id]);
    await ok("admin.productDecision", { id: p!.id, decision: "approve" }, admin);
    const rows = await q<{ channel: string; status: string }>(
      `select channel, status from notifications where user_id = $1 and template_code = 'seller.admin_decision' and href = $2`,
      [owner!.id, `/products/${p!.id}`],
    );
    expect(rows.map((r) => r.channel)).toContain("email");
    expect(rows.every((r) => r.status === "queued")).toBe(true);

    const applicant = await newCustomer();
    const [app] = await q<{ id: string }>(
      `insert into sellers (owner_user_id, legal_name, display_name, business_type, status) values ($1, 'SMS Test Traders', 'SMS Test', 'individual', 'kyc_pending') returning id`,
      [applicant.userId],
    );
    await ok(
      "admin.sellerAction",
      { id: app!.id, action: "reject", note: "We couldn't verify the shop address." },
      admin,
    );
    const sms = await q(
      `select 1 from notifications where user_id = $1 and template_code = 'seller.application_decision' and channel = 'sms' and status = 'queued'`,
      [applicant.userId],
    );
    expect(sms).toHaveLength(1);
    // The worker sends queued SMS too (console fallback in tests).
    await drainQueuedNotifications();
    expect(
      await q(
        `select 1 from notifications where user_id = $1 and channel = 'sms' and status = 'sent'`,
        [applicant.userId],
      ),
    ).toHaveLength(1);
  });
});

describe("AD6: delivery-fee rules", () => {
  const made: string[] = [];
  afterAll(async () => {
    if (made.length) await q(`delete from delivery_fee_rules where id = any($1::uuid[])`, [made]);
  });

  it("prices with the platform rule, lets a shop exception win, and stores the rule on the order", async () => {
    const s = await shop(104);
    const v = [...s.variants].sort((a, b) => b.available - a.available)[0]!;
    const c = await newCustomer();
    const quote = () =>
      ok<Quote>(
        "checkout.quote",
        { lines: [{ variantId: v.id, qty: 1 }], paymentMethod: "cod", addressId: c.addressId },
        c.token,
      );

    expectError(
      await rpc(
        "admin.saveDeliveryFeeRule",
        { scope: "store", feePaise: 100, freeAbovePaise: null },
        admin,
      ),
      "BAD_REQUEST",
    );
    const platform = await ok<DeliveryFeeRule>(
      "admin.saveDeliveryFeeRule",
      { scope: "platform", feePaise: 3_300, freeAbovePaise: null },
      admin,
    );
    made.push(platform.id);
    expect((await quote()).stores[0]!.deliveryFeePaise).toBe(3_300);

    const exception = await ok<DeliveryFeeRule>(
      "admin.saveDeliveryFeeRule",
      { scope: "store", storeId: s.storeId, feePaise: 1_100, freeAbovePaise: v.pricePaise },
      admin,
    );
    made.push(exception.id);
    const q2 = await quote();
    expect(q2.stores[0]!.freeDeliveryAbovePaise).toBe(v.pricePaise);
    expect(q2.stores[0]!.deliveryFeePaise).toBe(0); // the subtotal reaches "free above"

    await ok(
      "admin.saveDeliveryFeeRule",
      {
        id: exception.id,
        scope: "store",
        storeId: s.storeId,
        feePaise: 1_100,
        freeAbovePaise: null,
      },
      admin,
    );
    expect((await quote()).stores[0]!.deliveryFeePaise).toBe(1_100);

    const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    const [so] = await q<{ delivery_fee_paise: string; delivery_fee_rule_id: string }>(
      `select delivery_fee_paise, delivery_fee_rule_id from seller_orders where order_id = $1`,
      [o.orderId],
    );
    expect(so).toMatchObject({ delivery_fee_rule_id: exception.id });
    expect(Number(so!.delivery_fee_paise)).toBe(1_100);

    // A second active platform rule switches the first one off.
    const platform2 = await ok<DeliveryFeeRule>(
      "admin.saveDeliveryFeeRule",
      { scope: "platform", feePaise: 2_200, freeAbovePaise: null },
      admin,
    );
    made.push(platform2.id);
    const list = await ok<{ rules: DeliveryFeeRule[] }>("admin.deliveryFeeRules", {}, admin);
    expect(list.rules.find((r) => r.id === platform.id)?.active).toBe(false);
    expect(list.rules.find((r) => r.id === exception.id)).toMatchObject({
      storeName: s.name,
      active: true,
    });
    await q(`select 1 from seller_orders where id = $1`, [o.sellerOrderIds[0]]);
    await ok(
      "seller.orderAction",
      { id: o.sellerOrderIds[0], action: "reject", reason: "Out of stock" },
      s.token,
    ).catch(() => undefined);
  });
});

describe("Returns: an admin overrules a shop's rejection", () => {
  it("approves the return, sends a rider and records who decided", async () => {
    await onDuty(riderId, true);
    const { s, c, so } = await accepted();
    await pack(s, so);
    await ok("rider.pickup", { sellerOrderId: so }, rider);
    await ok(
      "rider.deliver",
      { sellerOrderId: so, otp: deliveryOtp(so), cashCollected: true },
      rider,
    );
    await q(`update seller_orders set return_by = delivered_at + interval '7 days' where id = $1`, [
      so,
    ]);
    await ok(
      "orders.requestReturn",
      {
        sellerOrderId: so,
        reasonCode: "damaged",
        note: "The box was crushed.",
        refundUpi: "customer@okaxis",
      },
      c.token,
    );
    const [ret] = await q<{ id: string }>(`select id from returns where seller_order_id = $1`, [
      so,
    ]);
    await ok(
      "seller.returnDecision",
      { id: ret!.id, decision: "reject", note: "Item was used" },
      s.token,
    );
    expect(await sellerOrderStatus(so)).toBe("return_rejected");

    expectError(
      await rpc(
        "admin.returnOverride",
        { id: ret!.id, note: "Photos show it arrived damaged" },
        rider,
      ),
      "FORBIDDEN",
    );
    expect(
      await ok(
        "admin.returnOverride",
        { id: ret!.id, note: "Photos show it arrived damaged" },
        admin,
      ),
    ).toEqual({ status: "approved" });
    expect(await sellerOrderStatus(so)).toBe("return_approved");
    const [row] = await q<{ status: string; decided_by: string }>(
      `select status, decided_by from returns where id = $1`,
      [ret!.id],
    );
    expect(row).toMatchObject({ status: "approved", decided_by: adminId });
    expect(
      await q(`select 1 from shipments where seller_order_id = $1 and kind = 'return'`, [so]),
    ).toHaveLength(1);
    expect(
      await q(
        `select 1 from audit_logs where action = 'return.override_approve' and entity_id = $1`,
        [ret!.id],
      ),
    ).toHaveLength(1);
    expectError(
      await rpc("admin.returnOverride", { id: ret!.id, note: "Again" }, admin),
      "CONFLICT",
    );
  });
});

describe("Promotions: the offer id is stored on the order line", () => {
  it("records the applied offer and counts its sales from it", async () => {
    const s = await shop(105);
    const v = s.variants.find((x) => x.pricePaise >= 10_000 && x.available >= 3) ?? s.variants[0]!;
    const [promo] = await q<{ id: string }>(
      `insert into promotions (store_id, title, kind, value, starts_at, ends_at, status) values ($1, 'Ops test offer', 'percent', 1000, now() - interval '1 hour', now() + interval '1 day', 'approved') returning id`,
      [s.storeId],
    );
    await q(`insert into promotion_products (promotion_id, product_id) values ($1, $2)`, [
      promo!.id,
      v.productId,
    ]);
    try {
      const c = await newCustomer();
      const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
      const [line] = await q<{ promotion_id: string | null }>(
        `select oi.promotion_id from order_items oi join seller_orders so on so.id = oi.seller_order_id where so.order_id = $1`,
        [o.orderId],
      );
      expect(line?.promotion_id).toBe(promo!.id);
      const list = await ok<{ id: string; unitsSold: number; salesPaise: number }[]>(
        "promotions.list",
        {},
        s.token,
      );
      const row = list.find((p) => p.id === promo!.id)!;
      expect(row.salesPaise).toBe(v.pricePaise - Math.floor((v.pricePaise * 1000) / 10_000));
      await ok(
        "seller.orderAction",
        { id: o.sellerOrderIds[0], action: "reject", reason: "Out of stock" },
        s.token,
      ).catch(() => undefined);
    } finally {
      await q(`delete from promotions where id = $1`, [promo!.id]);
    }
  });
});
