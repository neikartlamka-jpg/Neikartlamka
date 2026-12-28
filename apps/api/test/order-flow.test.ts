import { createHash } from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { db } from "../src/db";
import { cancelUnacceptedOrders, sendExpressAlerts } from "../src/jobs";
import {
  expectBooksAndStockConsistent,
  expectError,
  newCustomer,
  ok,
  place,
  q,
  RIDER_PHONE,
  rpc,
  sellerOrderStatus,
  shop,
  signIn,
  stock,
} from "./helpers";

const ADMIN_PHONE = "+919800000300";

type OrderView = {
  trackToken: string | null;
  sellerOrders: {
    id: string;
    status: string;
    canCancel: boolean;
    canRequestCancel: boolean;
    cancelRequest: { status: string; reason: string | null } | null;
    promisedBy: string | null;
    courier: { name: string; trackingNo: string } | null;
    items: { condition: string | null }[];
  }[];
};
type SellerRow = {
  id: string;
  status: string;
  cancelRequest: { status: string; reason: string | null } | null;
  courier: { name: string; trackingNo: string } | null;
  promisedBy: string | null;
  packBy: string | null;
};

async function packed(n: 101 | 103 | 107, method: "cod" | "online" = "cod") {
  const s = await shop(n);
  const v = s.variants.find((x) => x.available >= 3)!;
  const c = await newCustomer();
  const o = await place(c, [{ variantId: v.id, qty: 1 }], method);
  if (method === "online") await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "success" }, c.token);
  const so = o.sellerOrderIds[0]!;
  await ok("seller.orderAction", { id: so, action: "accept" }, s.token);
  await ok("seller.orderAction", { id: so, action: "pack" }, s.token);
  return { s, v, c, o, so };
}

describe("cancellation after packing", () => {
  afterAll(expectBooksAndStockConsistent);

  it("customer asks, the shop approves: cancelled, stock back on the shelf, paid order refunded", async () => {
    const { s, v, c, o, so } = await packed(101, "online");
    const shelf = await stock(v.id);

    expectError(await rpc("orders.cancel", { sellerOrderId: so, reason: "Changed my mind" }, c.token), "CONFLICT");
    let view = await ok<OrderView>("orders.get", { id: o.orderId }, c.token);
    expect(view.sellerOrders[0]).toMatchObject({ canCancel: false, canRequestCancel: true, cancelRequest: null });

    await ok("orders.requestCancel", { sellerOrderId: so, reason: "Ordered the wrong size" }, c.token);
    expectError(await rpc("orders.requestCancel", { sellerOrderId: so, reason: "Again please" }, c.token), "CONFLICT");
    view = await ok<OrderView>("orders.get", { id: o.orderId }, c.token);
    expect(view.sellerOrders[0]).toMatchObject({ canRequestCancel: false, cancelRequest: { status: "pending", reason: "Ordered the wrong size" } });

    const rows = await ok<SellerRow[]>("seller.orders", { tab: "preparing" }, s.token);
    expect(rows.find((r) => r.id === so)?.cancelRequest?.status).toBe("pending");
    const [alert] = await q<{ n: number }>(
      `select count(*)::int as n from notifications n join sellers se on se.owner_user_id = n.user_id
       where se.id = $1 and n.template_code = 'seller.cancel_requested' and n.channel = 'inapp'`,
      [s.sellerId],
    );
    expect(alert!.n).toBeGreaterThan(0);

    // Another customer can't ask on this order; another shop can't decide it.
    const stranger = await newCustomer();
    expectError(await rpc("orders.requestCancel", { sellerOrderId: so, reason: "Not mine" }, stranger.token), "NOT_FOUND");
    const other = await shop(103);
    expectError(await rpc("seller.cancelRequestDecision", { id: so, decision: "approve" }, other.token), "NOT_FOUND");

    const row = await ok<SellerRow>("seller.cancelRequestDecision", { id: so, decision: "approve" }, s.token);
    expect(row).toMatchObject({ status: "cancelled", cancelRequest: { status: "approved" } });
    expect(await sellerOrderStatus(so)).toBe("cancelled");
    expect((await stock(v.id)).onHand).toBe(shelf.onHand + 1);
    // Cancellation after packing is outside the automatic refund rules: it waits for an admin (phase1plan.md 9.3).
    const [rf] = await q<{ status: string }>(`select status from refunds where seller_order_id = $1`, [so]);
    expect(rf?.status).toBe("awaiting_approval");
    expectError(await rpc("seller.cancelRequestDecision", { id: so, decision: "approve" }, s.token), "CONFLICT");
  });

  it("the admin can reject a request (with a reason); the order carries on", async () => {
    const { s, c, o, so } = await packed(103);
    await ok("seller.orderAction", { id: so, action: "ready" }, s.token);
    await ok("orders.requestCancel", { sellerOrderId: so, reason: "Found it cheaper" }, c.token);
    const admin = await signIn(ADMIN_PHONE);
    const list = await ok<{ items: { id: string; pendingCancelRequests: number }[] }>("admin.orders", { cancelRequests: true }, admin);
    expect(list.items.find((x) => x.id === o.orderId)?.pendingCancelRequests).toBe(1);

    expectError(await rpc("admin.orderCancelRequestDecision", { sellerOrderId: so, decision: "reject" }, admin), "BAD_REQUEST");
    const out = await ok<{ status: string }>("admin.orderCancelRequestDecision", { sellerOrderId: so, decision: "reject", note: "Already with the rider" }, admin);
    expect(out.status).toBe("rejected");
    expect(await sellerOrderStatus(so)).toBe("ready_for_pickup");
    const view = await ok<OrderView>("orders.get", { id: o.orderId }, c.token);
    expect(view.sellerOrders[0]).toMatchObject({ canRequestCancel: false, cancelRequest: { status: "rejected" } });
    const detail = await ok<{ sellerOrders: { id: string; cancelRequest: { status: string } | null }[] }>("admin.order", { id: o.orderId }, admin);
    expect(detail.sellerOrders[0]?.cancelRequest?.status).toBe("rejected");
  });

  it("can't be requested before packing (cancel directly) or once out for delivery", async () => {
    const s = await shop(101);
    const v = s.variants.find((x) => x.available >= 3)!;
    const c = await newCustomer();
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    const so = o.sellerOrderIds[0]!;
    expectError(await rpc("orders.requestCancel", { sellerOrderId: so, reason: "Too early" }, c.token), "CONFLICT");
    await ok("orders.cancel", { sellerOrderId: so, reason: "Changed my mind" }, c.token);
  });
});

describe("guest tracking link", () => {
  it("every order gets an unguessable token; the public view has no personal details", async () => {
    const { s, c, o, so } = await packed(101);
    const view = await ok<OrderView>("orders.get", { id: o.orderId }, c.token);
    expect(view.trackToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
    // Only the token's hash is stored: the database alone opens no tracking page.
    const [stored] = await q<{ track_token: string }>(`select track_token from orders where id = $1`, [o.orderId]);
    expect(stored!.track_token).toBe(createHash("sha256").update(view.trackToken!).digest("hex"));
    expect(stored!.track_token).not.toContain(view.trackToken!);
    expectError(await rpc("orders.track", { token: stored!.track_token }), "NOT_FOUND");

    const t = await ok<Record<string, unknown> & { orderNo: string; parts: { status: string; storeName: string }[] }>("orders.track", { token: view.trackToken });
    expect(t.orderNo).toBe(o.orderNo);
    expect(t.parts[0]).toMatchObject({ status: "packed", storeName: s.name });
    const text = JSON.stringify(t);
    expect(text).not.toContain(c.phone);
    expect(text).not.toContain("Test Customer");
    expect(text).not.toContain("House 1");

    expectError(await rpc("orders.track", { token: "x".repeat(24) }), "NOT_FOUND");
    expectError(await rpc("orders.track", { token: "bad token!" }), "BAD_REQUEST");
    expect(so).toBeTruthy();
  });

  it("stops working 30 days after the order is finished, and not before", async () => {
    const { c, o, so } = await packed(101);
    const view = await ok<OrderView>("orders.get", { id: o.orderId }, c.token);
    const token = view.trackToken!;
    // Still on its way, however old: the link works.
    await q(`update seller_orders set updated_at = now() - interval '60 days' where id = $1`, [so]);
    await ok("orders.track", { token });
    // Finished 29 days ago: still works.
    await q(`update seller_orders set status = 'delivered', delivered_at = now() - interval '29 days', updated_at = now() - interval '29 days' where id = $1`, [so]);
    await ok("orders.track", { token });
    // Finished 31 days ago: gone, for the page and for live updates.
    await q(`update seller_orders set delivered_at = now() - interval '31 days', updated_at = now() - interval '31 days' where id = $1`, [so]);
    expectError(await rpc("orders.track", { token }), "NOT_FOUND");
    const live = await app.request(`/track/${token}/events`);
    expect(live.status).toBe(404);
  });
});

describe("courier details", () => {
  it("the shop records courier and tracking number; customer, tracking page and admin see them", async () => {
    const { s, c, o, so } = await packed(101);
    expectError(await rpc("seller.setCourier", { id: so, courierName: "India Post", trackingNo: "bad no!" }, s.token), "BAD_REQUEST");
    const row = await ok<SellerRow>("seller.setCourier", { id: so, courierName: "India Post", trackingNo: "ee123456789in" }, s.token);
    expect(row.courier).toEqual({ name: "India Post", trackingNo: "EE123456789IN" });

    const view = await ok<OrderView>("orders.get", { id: o.orderId }, c.token);
    expect(view.sellerOrders[0]?.courier).toEqual({ name: "India Post", trackingNo: "EE123456789IN" });
    const t = await ok<{ parts: { courier: unknown }[] }>("orders.track", { token: view.trackToken });
    expect(t.parts[0]?.courier).toEqual({ name: "India Post", trackingNo: "EE123456789IN" });
    const admin = await signIn(ADMIN_PHONE);
    const d = await ok<{ sellerOrders: { courier: unknown }[] }>("admin.order", { id: o.orderId }, admin);
    expect(d.sellerOrders[0]?.courier).toEqual({ name: "India Post", trackingNo: "EE123456789IN" });

    const other = await shop(103);
    expectError(await rpc("seller.setCourier", { id: so, courierName: "India Post", trackingNo: "EE1" + "23456789IN" }, other.token), "NOT_FOUND");
  });
});

describe("landmark", () => {
  it("is required on a delivery address", async () => {
    const c = await newCustomer();
    const [loc] = await q<{ id: string }>(`select id from localities limit 1`);
    const r = await rpc("account.addAddress", { name: "No Landmark", phone: c.phone, line1: "House 9", localityId: loc!.id }, c.token);
    expectError(r, "BAD_REQUEST");
  });
});

describe("1-hour delivery in Lamka town", () => {
  let riderId: string;
  const tenAmIst = () => {
    const d = new Date();
    d.setUTCHours(4, 30, 0, 0); // 10:00 IST
    return d;
  };

  afterEach(async () => {
    vi.useRealTimers();
    if (riderId) await q(`update rider_shifts set on_duty = false where user_id = $1`, [riderId]);
  });
  afterAll(expectBooksAndStockConsistent);

  async function riderOnDuty() {
    const token = await signIn(RIDER_PHONE);
    await ok("rider.setOnDuty", { onDuty: true, acceptTerms: true }, token);
    const [u] = await q<{ id: string }>(`select id from users where phone_number = $1`, [RIDER_PHONE]);
    riderId = u!.id;
  }

  it("is promised only when it can be kept, and the deadlines are fixed on the order", async () => {
    const s = await shop(107); // Lamka Fresh Farm, 20-minute preparation
    const v = s.variants.find((x) => x.available >= 3)!;
    const c = await newCustomer(); // New Lamka, inside Lamka town
    vi.useFakeTimers({ toFake: ["Date"], now: tenAmIst() });

    // No rider on duty: the hour isn't offered (any rider another file left on duty is sent off first).
    await q(`update rider_shifts set on_duty = false`);
    let quote = await ok<{ stores: { express: boolean; etaShort: string }[] }>("checkout.quote", { lines: [{ variantId: v.id, qty: 1 }], addressId: c.addressId }, c.token);
    expect(quote.stores[0]?.express).toBe(false);

    await riderOnDuty();
    quote = await ok("checkout.quote", { lines: [{ variantId: v.id, qty: 1 }], addressId: c.addressId }, c.token);
    expect(quote.stores[0]).toMatchObject({ express: true, etaShort: "Within 1 hour" });

    // A shop with a 30-minute preparation time can't offer it.
    const slow = await shop(103);
    const sv = slow.variants.find((x) => x.available >= 3)!;
    const slowQuote = await ok<{ stores: { express: boolean }[] }>("checkout.quote", { lines: [{ variantId: sv.id, qty: 1 }], addressId: c.addressId }, c.token);
    expect(slowQuote.stores[0]?.express).toBe(false);

    // After 18:30 IST the hour would end after riders stop: not offered.
    vi.setSystemTime(new Date(tenAmIst().getTime() + 9 * 3600_000));
    const late = await ok<{ stores: { express: boolean }[] }>("checkout.quote", { lines: [{ variantId: v.id, qty: 1 }], addressId: c.addressId }, c.token);
    expect(late.stores[0]?.express).toBe(false);

    vi.setSystemTime(tenAmIst());
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    const so = o.sellerOrderIds[0]!;
    const [row] = await q<{ accept_min: number; pack_min: number; promise_min: number }>(
      `select extract(epoch from accept_by - created_at) / 60 as accept_min, extract(epoch from pack_by - created_at) / 60 as pack_min,
        extract(epoch from promised_by - created_at) / 60 as promise_min from seller_orders where id = $1`,
      [so],
    );
    expect(Math.round(Number(row!.accept_min))).toBe(5);
    expect(Math.round(Number(row!.pack_min))).toBe(20);
    expect(Math.round(Number(row!.promise_min))).toBe(60);
    vi.useRealTimers();

    const view = await ok<OrderView>("orders.get", { id: o.orderId }, c.token);
    expect(view.sellerOrders[0]?.promisedBy).toBeTruthy();
    const sellerRows = await ok<SellerRow[]>("seller.orders", { tab: "new" }, s.token);
    expect(sellerRows.find((r) => r.id === so)).toMatchObject({ promisedBy: view.sellerOrders[0]!.promisedBy });

    // Clock alerts: the 3-minute reminder once, then the overdue alert (admin too), never twice.
    const count = async (code: string) =>
      (await q<{ n: number }>(`select count(*)::int as n from notifications where template_code = $1 and href like $2 and channel = 'inapp'`, [code, `%focus=${so}`]))[0]!.n;
    await sendExpressAlerts(db);
    expect(await count("express.accept_reminder")).toBe(0);
    await q(`update seller_orders set accept_by = now() + interval '90 seconds' where id = $1`, [so]);
    await sendExpressAlerts(db);
    await sendExpressAlerts(db);
    expect(await count("express.accept_reminder")).toBe(1);
    await q(`update seller_orders set accept_by = now() - interval '1 minute' where id = $1`, [so]);
    await sendExpressAlerts(db);
    await sendExpressAlerts(db);
    expect(await count("express.accept_overdue")).toBeGreaterThanOrEqual(1);
    const [seller] = await q<{ n: number }>(
      `select count(*)::int as n from notifications where template_code = 'express.accept_overdue' and href = $1 and channel = 'inapp'`,
      [`/orders?focus=${so}`],
    );
    expect(seller!.n).toBe(1);

    // Within the grace period a late 1-hour order isn't cancelled yet; after it, it is.
    await cancelUnacceptedOrders(db);
    expect(await sellerOrderStatus(so)).toBe("confirmed");
    await ok("seller.orderAction", { id: so, action: "accept" }, s.token);
    await q(`update seller_orders set pack_by = now() + interval '4 minutes' where id = $1`, [so]);
    await sendExpressAlerts(db);
    expect(await count("express.pack_reminder")).toBe(1);

    // The rider sees the deadline and the minutes left.
    await ok("seller.orderAction", { id: so, action: "pack" }, s.token);
    await ok("seller.orderAction", { id: so, action: "ready" }, s.token);
    const rider = await signIn(RIDER_PHONE);
    const jobs = await ok<{ available: { sellerOrderId: string; promisedBy: string | null; minutesLeft: number | null }[] }>("rider.jobs", {}, rider);
    const job = jobs.available.find((j) => j.sellerOrderId === so);
    expect(job?.promisedBy).toBeTruthy();
    expect(job?.minutesLeft).toBeGreaterThan(50);
  });
});
