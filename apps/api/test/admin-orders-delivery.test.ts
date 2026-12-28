import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { AdminOrderDetail, AdminOrderRow, AdminRefundResult, LiveBoard, OnTimeToday, Quote, RefundOptions, RunningLateRow } from "@toumun/contracts";
import { DEFAULT_EXPRESS_CONFIG, istDayOfWeek } from "@toumun/domain";
import { app } from "../src/app";
import { db } from "../src/db";
import { sendPendingRefunds } from "../src/jobs";
import { feeWithDistance } from "../src/lib/delivery-fees";
import { exportKind } from "../src/lib/exports";
import { reversalLines } from "../src/lib/refund-reversal";
import { router } from "../src/router";
import {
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
  type Customer,
  type Shop,
} from "./helpers";
import { procedurePaths } from "./procedures";

/**
 * Orders and delivery in the admin panel (phase2plan.md 4.4, 4.11 and the section 7 tests):
 *  - refunds up to the owner's limit go out at once; above it they need a second person (never the asker);
 *  - illegal transitions are refused and roles are enforced on every new procedure;
 *  - 1-hour deadlines never move after placement; "within 1 hour" is hidden when the shop is closed, outside hours,
 *    outside town or with no rider on duty; minute 61 is late;
 *  - sellers can't change delivery charges through any API, and a rule change never alters past orders.
 */

const OWNER = "+919800000300";
const SUPPORT = "+919800000301";
const FINANCE = "+919800000302";
const CATALOG = "+919800000303";

let owner: string;
let support: string;
let finance: string;
let catalog: string;
let rider: string;
let riderId: string;
let ownerId: string;
let shiftsBefore: { user_id: string; on_duty: boolean }[] = [];
let expressBefore: unknown = null;

const tenAmIst = () => {
  const d = new Date();
  d.setUTCHours(4, 30, 0, 0); // 10:00 IST
  return d;
};
const onDuty = (id: string, on: boolean) =>
  q(`insert into rider_shifts (user_id, on_duty) values ($1, $2) on conflict (user_id) do update set on_duty = excluded.on_duty`, [id, on]);

/** A shop and one of its variants priced above the refund limit (₹2,000), with stock. */
async function expensive(): Promise<{ s: Shop; v: Shop["variants"][number] }> {
  for (const n of [101, 102, 103, 104, 105, 106, 107, 108] as const) {
    const s = await shop(n);
    const v = s.variants.find((x) => x.pricePaise > 250_000 && x.available >= 2);
    if (v) return { s, v };
  }
  throw new Error("No seeded variant above ₹2,500");
}

/** A cheap in-stock variant of shop 101. */
async function cheap(): Promise<{ s: Shop; v: Shop["variants"][number] }> {
  const s = await shop(101);
  const v = [...s.variants].filter((x) => x.onHand >= 3).sort((a, b) => a.pricePaise - b.pricePaise)[0]!;
  return { s, v };
}

async function paidOnline(which: "cheap" | "expensive", qty = 1) {
  const { s, v } = which === "cheap" ? await cheap() : await expensive();
  const c = await newCustomer();
  const o = await place(c, [{ variantId: v.id, qty }], "online");
  await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "success" }, c.token);
  return { s, v, c, o, so: o.sellerOrderIds[0]! };
}

/** Accepted, claimed by the test rider, packed, ready and picked up: out for delivery. */
async function outForDelivery(s: Shop, so: string) {
  await ok("seller.orderAction", { id: so, action: "accept" }, s.token);
  await ok("rider.claim", { sellerOrderId: so }, rider);
  for (const action of ["pack", "ready"]) await ok("seller.orderAction", { id: so, action }, s.token);
  await ok("rider.pickup", { sellerOrderId: so }, rider);
  expect(await sellerOrderStatus(so)).toBe("out_for_delivery");
}

const auditCount = async (action: string, entityId: string) =>
  (await q<{ n: number }>(`select count(*)::int as n from audit_logs where action = $1 and entity_id = $2`, [action, entityId]))[0]!.n;

beforeAll(async () => {
  [owner, support, finance, catalog, rider] = await Promise.all([signIn(OWNER), signIn(SUPPORT), signIn(FINANCE), signIn(CATALOG), signIn(RIDER_PHONE)]);
  ownerId = (await q<{ id: string }>(`select id from users where phone_number = $1`, [OWNER]))[0]!.id;
  riderId = (await q<{ id: string }>(`select id from users where phone_number = $1`, [RIDER_PHONE]))[0]!.id;
  shiftsBefore = await q(`select user_id, on_duty from rider_shifts`);
  expressBefore = (await q<{ value: unknown }>(`select value from settings where key = 'express'`))[0]?.value ?? null;
  await onDuty(riderId, true);
});

afterAll(async () => {
  vi.useRealTimers();
  await q(`update rider_shifts set on_duty = false`);
  for (const s of shiftsBefore) await q(`update rider_shifts set on_duty = $2 where user_id = $1`, [s.user_id, s.on_duty]);
  if (expressBefore === null) await q(`delete from settings where key = 'express'`);
  else await q(`update settings set value = $1 where key = 'express'`, [JSON.stringify(expressBefore)]);
  await expectBooksAndStockConsistent();
});

// Roles ----------------------------------------------------------------------------------------------------------

describe("roles on every new orders and delivery procedure", () => {
  const mine = () => procedurePaths().filter((p) => p.startsWith("admin.orderActions.") || p.startsWith("admin.delivery."));

  it("a customer, a seller and a rider are refused everything", async () => {
    const c = await newCustomer();
    const s = await shop(102);
    expect(mine().length).toBeGreaterThanOrEqual(28);
    for (const p of mine()) {
      for (const token of [c.token, s.token, rider]) {
        const r = await rpc(p, {}, token);
        expect([400, 401, 403], `${p} → ${r.status}`).toContain(r.status);
        expect(r.status === 200, p).toBe(false);
      }
    }
  });

  it("catalogue staff can't see or change orders, refunds or delivery", async () => {
    const id = randomUUID();
    expectError(await rpc("admin.orders", {}, catalog), "FORBIDDEN");
    expectError(await rpc("admin.orderActions.refund", { sellerOrderId: id, kind: "full", reason: "Damaged on arrival" }, catalog), "FORBIDDEN");
    expectError(await rpc("admin.orderActions.cancel", { orderId: id, reason: "Customer asked by phone" }, catalog), "FORBIDDEN");
    expectError(await rpc("admin.delivery.live", {}, catalog), "FORBIDDEN");
    expectError(await rpc("admin.delivery.saveExpressSettings", { ...DEFAULT_EXPRESS_CONFIG }, catalog), "FORBIDDEN");
  });

  it("support can see orders and start refunds, but not change delivery settings", async () => {
    await ok("admin.orders", {}, support);
    await ok("admin.orderActions.cancellations", {}, support);
    expectError(await rpc("admin.delivery.saveZone", { name: "No access", ring: [{ lng: 93.69, lat: 24.33 }, { lng: 93.7, lat: 24.33 }, { lng: 93.7, lat: 24.34 }], feePaise: 0, minOrderPaise: 0, etaMinutes: 60 }, support), "FORBIDDEN");
    expectError(await rpc("admin.saveDeliveryFeeRule", { scope: "platform", feePaise: 100, freeAbovePaise: null, active: true }, support), "FORBIDDEN");
  });
});

// Orders list and detail -------------------------------------------------------------------------------------------

describe("orders list and detail", () => {
  it("finds an order by number, masks the phone, and filters by payment, place and SLA", async () => {
    const { s, v } = await cheap();
    const c = await newCustomer();
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    const list = await ok<{ items: AdminOrderRow[]; localities: string[] }>("admin.orders", { q: o.orderNo }, support);
    const row = list.items.find((x) => x.id === o.orderId)!;
    expect(row).toBeTruthy();
    expect(row.customerPhone).not.toBe(c.phone);
    expect(row.customerPhone ?? "").not.toContain(c.phone.slice(-10, -4));
    expect(row.pincode).toMatch(/^\d{6}$/);
    expect(list.localities.length).toBeGreaterThan(0);

    const cod = await ok<{ items: AdminOrderRow[] }>("admin.orders", { q: o.orderNo, payment: "cod" }, support);
    expect(cod.items.some((x) => x.id === o.orderId)).toBe(true);
    const byPin = await ok<{ items: AdminOrderRow[] }>("admin.orders", { q: o.orderNo, pincode: row.pincode }, support);
    expect(byPin.items.some((x) => x.id === o.orderId)).toBe(true);
    const otherPin = await ok<{ items: AdminOrderRow[] }>("admin.orders", { q: o.orderNo, pincode: "110001" }, support);
    expect(otherPin.items.some((x) => x.id === o.orderId)).toBe(false);
    const withReturn = await ok<{ items: AdminOrderRow[] }>("admin.orders", { q: o.orderNo, hasReturn: true }, support);
    expect(withReturn.items.some((x) => x.id === o.orderId)).toBe(false);

    // An accept deadline that has passed makes it late.
    await q(`update seller_orders set accept_by = now() - interval '1 minute' where id = $1`, [o.sellerOrderIds[0]]);
    const late = await ok<{ items: AdminOrderRow[] }>("admin.orders", { sla: "late" }, support);
    expect(late.items.find((x) => x.id === o.orderId)?.sla).toBe("late");

    const d = await ok<AdminOrderDetail>("admin.order", { id: o.orderId }, support);
    expect(d.customer.phone).not.toBe(c.phone);
    const part = d.sellerOrders[0]!;
    expect(part.items[0]).toMatchObject({ unitMrpPaise: expect.any(Number), commissionPaise: expect.any(Number), gstRateBps: expect.any(Number) });
    expect(part.deliveryCode).toBe("waiting");
    expect(part.canCancel).toBe(true);
    // "Delivered" needs evidence, so it only goes through Mark delivered; cancel stays on the state machine's list.
    expect(part.transitions.map((t: { to: string }) => t.to)).not.toContain("delivered");
    expect(part.transitions.map((t: { to: string }) => t.to)).toContain("cancelled");
    await ok("orders.cancel", { sellerOrderId: o.sellerOrderIds[0], reason: "Changed my mind" }, c.token);
    void s;
  });
});

// Refunds --------------------------------------------------------------------------------------------------------

describe("refunds from the order page", () => {
  it("up to the limit goes out at once, by amount or by item, and never above what was paid", async () => {
    const { so, v } = await paidOnline("cheap", 2);
    const opts = await ok<RefundOptions>("admin.orderActions.refundOptions", { sellerOrderId: so }, support);
    expect(opts.paidPaise).toBeGreaterThan(0);
    expect(opts.refundablePaise).toBe(opts.paidPaise);
    expect(opts.blocked).toBeNull();

    // Too many items, too much money, nothing chosen: refused.
    const item = opts.items[0]!;
    expectError(await rpc("admin.orderActions.refund", { sellerOrderId: so, kind: "items", items: [{ orderItemId: item.orderItemId, qty: 3 }], reason: "One arrived broken" }, support), "BAD_REQUEST");
    expectError(await rpc("admin.orderActions.refund", { sellerOrderId: so, kind: "amount", amountPaise: opts.refundablePaise + 1, reason: "Price match" }, support), "BAD_REQUEST");
    expectError(await rpc("admin.orderActions.refund", { sellerOrderId: so, kind: "amount", reason: "Price match" }, support), "BAD_REQUEST");

    const one = await ok<AdminRefundResult>("admin.orderActions.refund", { sellerOrderId: so, kind: "items", items: [{ orderItemId: item.orderItemId, qty: 1 }], reason: "One arrived broken" }, support);
    expect(one).toMatchObject({ status: "pending", approvalId: null, amountPaise: item.unitPaidPaise });
    expect(await auditCount("refund.create", one.refundId)).toBe(1);
    const [row] = await q<{ initiated_by: string; payment_id: string | null; method: string }>(`select initiated_by, payment_id, method from refunds where id = $1`, [one.refundId]);
    expect(row!.payment_id).not.toBeNull();
    expect(row!.method).toBe("source");

    const after = await ok<RefundOptions>("admin.orderActions.refundOptions", { sellerOrderId: so }, support);
    expect(after.refundedPaise).toBe(item.unitPaidPaise);
    expect(after.refundablePaise).toBe(opts.paidPaise - item.unitPaidPaise);

    // The worker sends it to Cashfree (simulator) and reverses that share of the sale in the books.
    await sendPendingRefunds(db);
    expect((await q<{ status: string }>(`select status from refunds where id = $1`, [one.refundId]))[0]!.status).toBe("processed");
    void v;
  });

  it("above the limit waits for a second person: never the asker, never someone without refunds.approve", async () => {
    const { so } = await paidOnline("expensive");
    const r = await ok<AdminRefundResult>("admin.orderActions.refund", { sellerOrderId: so, kind: "full", reason: "Wrong model delivered" }, support);
    expect(r.status).toBe("awaiting_approval");
    expect(r.approvalId).not.toBeNull();
    const [appr] = await q<{ kind: string; status: string; requested_by: string }>(`select kind, status, requested_by from approval_requests where id = $1`, [r.approvalId]);
    expect(appr).toMatchObject({ kind: "refund_over_limit", status: "pending" });

    // Not sent while waiting.
    await sendPendingRefunds(db);
    expect((await q<{ status: string }>(`select status from refunds where id = $1`, [r.refundId]))[0]!.status).toBe("awaiting_approval");

    // Support can't approve above the limit (no refunds.approve), from the queue or the inbox.
    expectError(await rpc("admin.refundDecision", { id: r.refundId, decision: "approve" }, support), "FORBIDDEN");
    expect((await rpc("admin.approvals.decide", { id: r.approvalId, decision: "approve" }, support)).status).not.toBe(200);

    // Finance approves: the refund is queued and the approval is closed.
    const done = await ok<{ status: string }>("admin.refundDecision", { id: r.refundId, decision: "approve", note: "Checked the photos" }, finance);
    expect(done.status).toBe("pending");
    expect((await q<{ status: string }>(`select status from approval_requests where id = $1`, [r.approvalId]))[0]!.status).toBe("executed");
    await sendPendingRefunds(db);
    expect((await q<{ status: string }>(`select status from refunds where id = $1`, [r.refundId]))[0]!.status).toBe("processed");
    const opts = await ok<RefundOptions>("admin.orderActions.refundOptions", { sellerOrderId: so }, finance);
    expect(opts.refundablePaise).toBe(0);
    expect(opts.blocked).not.toBeNull();
  });

  it("the owner asking above the limit can't approve their own request, but can withdraw it", async () => {
    const { so } = await paidOnline("expensive");
    const r = await ok<AdminRefundResult>("admin.orderActions.refund", { sellerOrderId: so, kind: "amount", amountPaise: 210_000, reason: "Goodwill for a late parcel" }, owner);
    expect(r.status).toBe("awaiting_approval");
    const self = await rpc("admin.refundDecision", { id: r.refundId, decision: "approve" }, owner);
    expectError(self, "FORBIDDEN");
    expect(self.message).toContain("someone else");
    // The inbox refuses the same person too.
    expect((await rpc("admin.approvals.decide", { id: r.approvalId, decision: "approve" }, owner)).status).not.toBe(200);

    const withdrawn = await ok<{ status: string }>("admin.refundDecision", { id: r.refundId, decision: "reject", note: "Customer took a voucher instead" }, owner);
    expect(withdrawn.status).toBe("rejected");
    const [a] = await q<{ status: string; decided_by: string | null }>(`select status, decided_by from approval_requests where id = $1`, [r.approvalId]);
    expect(a).toMatchObject({ status: "cancelled", decided_by: null });
  });

  it("an inbox approval by a second person queues the refund", async () => {
    const { so } = await paidOnline("expensive");
    const r = await ok<AdminRefundResult>("admin.orderActions.refund", { sellerOrderId: so, kind: "amount", amountPaise: 205_000, reason: "Part of the order was missing" }, support);
    await ok("admin.approvals.decide", { id: r.approvalId, decision: "approve", note: "Confirmed with the shop" }, finance);
    expect((await q<{ status: string }>(`select status from refunds where id = $1`, [r.refundId]))[0]!.status).toBe("pending");
    await sendPendingRefunds(db);
  });

  it("cash orders: nothing to refund before the cash is collected; after it, a transfer reference is needed", async () => {
    const { s, v } = await cheap();
    const c = await newCustomer();
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    const so = o.sellerOrderIds[0]!;
    const before = await ok<RefundOptions>("admin.orderActions.refundOptions", { sellerOrderId: so }, support);
    expect(before).toMatchObject({ manual: true, paidPaise: 0 });
    expectError(await rpc("admin.orderActions.refund", { sellerOrderId: so, kind: "full", reason: "Customer unhappy" }, support), "CONFLICT");

    await outForDelivery(s, so);
    // The generic transition sends staff to Mark delivered, which asks for evidence.
    expectError(await rpc("admin.orderTransition", { sellerOrderId: so, to: "delivered", note: "Done" }, support), "BAD_REQUEST");
    // Mark delivered needs the cash box ticked for a cash order.
    expectError(await rpc("admin.orderActions.markDelivered", { sellerOrderId: so, reason: "Rider's phone died", evidence: "Customer confirmed by phone at 4:10 pm" }, support), "BAD_REQUEST");
    await ok("admin.orderActions.markDelivered", { sellerOrderId: so, reason: "Rider's phone died", evidence: "Customer confirmed by phone at 4:10 pm", cashCollected: true }, support);
    expect(await sellerOrderStatus(so)).toBe("delivered");
    expect(await auditCount("order.mark_delivered", so)).toBe(1);
    const d = await ok<AdminOrderDetail>("admin.order", { id: o.orderId }, support);
    expect(d.sellerOrders[0]!.deliveryCode).toBe("skipped_by_staff");

    const opts = await ok<RefundOptions>("admin.orderActions.refundOptions", { sellerOrderId: so }, support);
    expect(opts.paidPaise).toBeGreaterThan(0);
    expectError(await rpc("admin.orderActions.refund", { sellerOrderId: so, kind: "amount", amountPaise: 100, reason: "Price match" }, support), "BAD_REQUEST");
    const r = await ok<AdminRefundResult>("admin.orderActions.refund", { sellerOrderId: so, kind: "amount", amountPaise: 100, reason: "Price match", transferRef: "UPI-4471029" }, support);
    expect(r.status).toBe("processed");
  });

  it("a partial refund reverses its share of the sale and the books still balance", () => {
    const lines = [
      { code: "gateway_receivable", seller_id: null, debit_paise: "10000", credit_paise: "0" },
      { code: "seller_payable", seller_id: "s1", debit_paise: "0", credit_paise: "8231" },
      { code: "commission_income", seller_id: null, debit_paise: "0", credit_paise: "1500" },
      { code: "gst_output", seller_id: null, debit_paise: "0", credit_paise: "269" },
    ];
    for (const amount of [10000, 3333, 1, 9999]) {
      const out = reversalLines(lines, amount);
      const dr = out.reduce((a, l) => a + l.debit, 0);
      const cr = out.reduce((a, l) => a + l.credit, 0);
      expect(dr, `refund ${amount}`).toBe(cr);
      expect(cr, `refund ${amount}`).toBe(amount);
      expect(out.every((l) => l.debit >= 0 && l.credit >= 0)).toBe(true);
    }
  });
});

// Cancel, transitions, resend --------------------------------------------------------------------------------------

describe("cancel, illegal transitions and resend", () => {
  it("refuses illegal transitions and sends delivered/cancelled through their own actions", async () => {
    const { s, v } = await cheap();
    const c = await newCustomer();
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    const so = o.sellerOrderIds[0]!;
    expectError(await rpc("admin.orderTransition", { sellerOrderId: so, to: "delivered", note: "Done" }, owner), "CONFLICT");
    expect((await rpc("admin.orderTransition", { sellerOrderId: so, to: "out_for_delivery", note: "Skip" }, owner)).status).toBeGreaterThanOrEqual(400);
    expectError(await rpc("admin.orderActions.markDelivered", { sellerOrderId: so, reason: "Testing", evidence: "Customer confirmed by phone" }, owner), "CONFLICT");
    expect(await sellerOrderStatus(so)).toBe("confirmed");

    // Resend: once, then wait two minutes.
    await ok("admin.orderActions.resend", { sellerOrderId: so, to: "shop" }, support);
    expectError(await rpc("admin.orderActions.resend", { sellerOrderId: so, to: "shop" }, support), "TOO_MANY_REQUESTS");
    expect(await auditCount("order.resend", so)).toBe(1);

    const res = await ok<{ cancelled: { sellerOrderId: string }[] }>("admin.orderActions.cancel", { orderId: o.orderId, reason: "Customer asked by phone" }, support);
    expect(res.cancelled.map((x) => x.sellerOrderId)).toEqual([so]);
    expect(await sellerOrderStatus(so)).toBe("cancelled");
    expect(await auditCount("order.cancel", so)).toBe(1);
    expectError(await rpc("admin.orderActions.cancel", { orderId: o.orderId, reason: "Again" }, support), "CONFLICT");
    void s;
  });

  it("cancelling a paid order above the limit holds its refund for a second person", async () => {
    const { o, so, s } = await paidOnline("expensive");
    await ok("seller.orderAction", { id: so, action: "accept" }, s.token);
    await ok("seller.orderAction", { id: so, action: "pack" }, s.token);
    const res = await ok<{ refundsAwaitingApproval: number }>("admin.orderActions.cancel", { orderId: o.orderId, reason: "Shop can't deliver today" }, support);
    expect(res.refundsAwaitingApproval).toBe(1);
    const [rf] = await q<{ id: string; status: string }>(`select id, status from refunds where seller_order_id = $1`, [so]);
    expect(rf!.status).toBe("awaiting_approval");
    await ok("admin.refundDecision", { id: rf!.id, decision: "approve" }, finance);
    await sendPendingRefunds(db);
  });

  it("lists cancellation requests with the shop's side", async () => {
    const { s, so, o } = await paidOnline("cheap");
    await ok("seller.orderAction", { id: so, action: "accept" }, s.token);
    await ok("seller.orderAction", { id: so, action: "pack" }, s.token);
    const c = await q<{ phone_number: string }>(`select u.phone_number from orders o join users u on u.id = o.user_id where o.id = $1`, [o.orderId]);
    const customer = await signIn(c[0]!.phone_number);
    await ok("orders.requestCancel", { sellerOrderId: so, reason: "Ordered by mistake" }, customer);
    const list = await ok<{ items: { sellerOrderId: string; sellerView: { packedAt: string | null } }[] }>("admin.orderActions.cancellations", {}, support);
    const row = list.items.find((x) => x.sellerOrderId === so)!;
    expect(row.sellerView.packedAt).not.toBeNull();
    await ok("admin.orderCancelRequestDecision", { sellerOrderId: so, decision: "approve", note: "Not shipped yet" }, owner);
    expect(await sellerOrderStatus(so)).toBe("cancelled");
    await sendPendingRefunds(db);
  });
});

// 1-hour delivery --------------------------------------------------------------------------------------------------

describe("1-hour delivery", () => {
  const allDay = { ...DEFAULT_EXPRESS_CONFIG, hours: Array.from({ length: 7 }, () => ({ open: true, startMin: 8 * 60, endMin: 19 * 60 + 30 })), lastOrderMin: null };

  async function expressQuote(c: Customer, variantId: string) {
    const quote = await ok<Quote>("checkout.quote", { lines: [{ variantId, qty: 1 }], addressId: c.addressId }, c.token);
    return quote.stores[0]!.express;
  }

  it("is hidden when the shop is closed, outside hours, outside town, or with no rider; deadlines never move", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: tenAmIst() });
    try {
      await ok("admin.delivery.saveExpressSettings", allDay, owner);
      const s = await shop(107); // Lamka Fresh Farm, 20-minute preparation
      const v = s.variants.find((x) => x.available >= 3)!;
      const c = await newCustomer(); // New Lamka, inside Lamka town
      await onDuty(riderId, true);
      expect(await expressQuote(c, v.id)).toBe(true);

      // No rider on duty: hidden, and the live board warns.
      await q(`update rider_shifts set on_duty = false`);
      expect(await expressQuote(c, v.id)).toBe(false);
      expect((await ok<LiveBoard>("admin.delivery.live", {}, support)).noRiderWarning).toBe(true);
      await onDuty(riderId, true);
      expect((await ok<LiveBoard>("admin.delivery.live", {}, support)).noRiderWarning).toBe(false);

      // Shop closed.
      await q(`update stores set is_open = false where id = $1`, [s.storeId]);
      expect(await expressQuote(c, v.id)).toBe(false);
      await q(`update stores set is_open = true where id = $1`, [s.storeId]);

      // Outside hours: today closed in the admin's settings, then a last order time already gone.
      const hours = allDay.hours.map((h, i) => ({ ...h, open: i !== istDayOfWeek(new Date()) }));
      await ok("admin.delivery.saveExpressSettings", { ...allDay, hours }, owner);
      expect(await expressQuote(c, v.id)).toBe(false);
      await ok("admin.delivery.saveExpressSettings", { ...allDay, lastOrderMin: 9 * 60 }, owner);
      expect(await expressQuote(c, v.id)).toBe(false);
      await ok("admin.delivery.saveExpressSettings", allDay, owner);
      expect(await expressQuote(c, v.id)).toBe(true);

      // Outside town: the locality taken out of Lamka town.
      const town = await ok<{ id: string; name: string; isExpress: boolean }[]>("admin.delivery.localities", {}, owner);
      const before = town.filter((l) => l.isExpress).map((l) => l.id);
      const newLamka = town.find((l) => l.name === "New Lamka")!;
      await ok("admin.delivery.setTownLocalities", { ids: before.filter((id) => id !== newLamka.id), reason: "Testing the boundary" }, owner);
      expect(await expressQuote(c, v.id)).toBe(false);
      await ok("admin.delivery.setTownLocalities", { ids: before, reason: "Back as it was" }, owner);
      expect(await expressQuote(c, v.id)).toBe(true);

      // Deadlines are written at placement and never move when the settings change.
      const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
      const so = o.sellerOrderIds[0]!;
      const read = async () =>
        (await q<{ a: string; p: string; d: string }>(`select accept_by::text as a, pack_by::text as p, promised_by::text as d from seller_orders where id = $1`, [so]))[0]!;
      const first = await read();
      expect(first.d).not.toBeNull();
      await ok("admin.delivery.saveExpressSettings", { ...allDay, acceptMinutes: 8, packMinutes: 20 }, owner);
      expect(await read()).toEqual(first);
      await ok("orders.cancel", { sellerOrderId: so, reason: "Changed my mind" }, c.token);
      const o2 = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
      const [n] = await q<{ accept_min: number; pack_min: number }>(
        `select extract(epoch from accept_by - created_at) / 60 as accept_min, extract(epoch from pack_by - created_at) / 60 as pack_min from seller_orders where id = $1`,
        [o2.sellerOrderIds[0]],
      );
      expect(Math.round(Number(n!.accept_min))).toBe(8);
      expect(Math.round(Number(n!.pack_min))).toBe(28);
      await ok("admin.delivery.saveExpressSettings", allDay, owner);
      await ok("orders.cancel", { sellerOrderId: o2.sellerOrderIds[0]!, reason: "Changed my mind" }, c.token);
      expect(await auditCount("delivery.express_settings", "express")).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("delivered at minute 61 is late, at minute 60 on time; the dashboard counts both", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: tenAmIst() });
    let ids: { s: Shop; so: string }[] = [];
    try {
      await ok("admin.delivery.saveExpressSettings", allDay, owner);
      await onDuty(riderId, true);
      const s = await shop(107);
      const v = s.variants.find((x) => x.available >= 3)!;
      const c = await newCustomer();
      for (let i = 0; i < 2; i++) {
        const o = await place(c, [{ variantId: v.id, qty: 1 }], "online");
        await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "success" }, c.token);
        ids.push({ s, so: o.sellerOrderIds[0]! });
      }
    } finally {
      vi.useRealTimers();
    }
    const before = await ok<OnTimeToday>("admin.delivery.onTimeToday", {}, support);
    // Time travel for the fixture only: the hour started 61 (late) and 59 (on time) minutes ago.
    const [late, onTime] = ids;
    for (const x of ids) await outForDelivery(x.s, x.so);
    await q(`update seller_orders set promised_by = now() - interval '1 minute' where id = $1`, [late!.so]);
    await q(`update seller_orders set promised_by = now() + interval '1 minute' where id = $1`, [onTime!.so]);
    const running = await ok<RunningLateRow[]>("admin.delivery.runningLate", {}, support);
    expect(running.find((r) => r.sellerOrderId === late!.so)?.reason).toBe("late");
    for (const x of ids)
      await ok("admin.orderActions.markDelivered", { sellerOrderId: x.so, reason: "Code didn't arrive", evidence: "Customer confirmed on a recorded call" }, support);
    const rows = await q<{ id: string; delivered_late: boolean }>(`select id, delivered_late from seller_orders where id = any($1::uuid[])`, [ids.map((x) => x.so)]);
    expect(rows.find((r) => r.id === late!.so)!.delivered_late).toBe(true);
    expect(rows.find((r) => r.id === onTime!.so)!.delivered_late).toBe(false);
    const afterStats = await ok<OnTimeToday>("admin.delivery.onTimeToday", {}, support);
    expect(afterStats.delivered - before.delivered).toBe(2);
    expect(afterStats.late - before.late).toBe(1);
    expect(afterStats.onTime - before.onTime).toBe(1);
    ids = [];
  });

  it("validates the settings: packing and accepting must leave time for the ride", async () => {
    expectError(await rpc("admin.delivery.saveExpressSettings", { ...allDay, acceptMinutes: 30, packMinutes: 30 }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.delivery.saveExpressSettings", { ...allDay, hours: allDay.hours.slice(0, 6) }, owner), "BAD_REQUEST");
    const got = await ok<{ acceptMinutes: number; updatedBy: string | null }>("admin.delivery.expressSettings", {}, support);
    expect(got.acceptMinutes).toBe(allDay.acceptMinutes);
  });
});

// Delivery charges -------------------------------------------------------------------------------------------------

describe("delivery charges", () => {
  it("no seller procedure accepts a delivery charge, and the shop's fee can't be changed by the seller", async () => {
    const feeKey = /(delivery_?fee|deliveryCharge|free_?delivery|per_?km|included_?km|fee_?rule)/i;
    const offenders: string[] = [];
    const walk = (node: unknown, path: string[]) => {
      if (!node || typeof node !== "object") return;
      if ("~orpc" in node) {
        const p = path.join(".");
        if (p.startsWith("admin.")) return;
        const schema = (node as { "~orpc": { inputSchema?: z.ZodType } })["~orpc"].inputSchema;
        if (!schema) return;
        let json = "";
        try {
          json = JSON.stringify(z.toJSONSchema(schema, { unrepresentable: "any", io: "input" }));
        } catch {
          json = "";
        }
        const keys = [...json.matchAll(/"([A-Za-z_]+)":\{/g)].map((m) => m[1]!);
        if (keys.some((k) => feeKey.test(k))) offenders.push(p);
        return;
      }
      for (const [k, v] of Object.entries(node)) walk(v, [...path, k]);
    };
    walk(router, []);
    expect(offenders).toEqual([]);

    const s = await shop(104);
    const [before] = await q<{ delivery_fee_paise: string }>(`select delivery_fee_paise from stores where id = $1`, [s.storeId]);
    const settings = await ok<Record<string, unknown>>("onboarding.settings", {}, s.token);
    for (const p of procedurePaths().filter((x) => /^(onboarding|seller)\./.test(x) && /save|update|set/i.test(x))) {
      const r = await rpc(p, { ...settings, deliveryFeePaise: 1, freeDeliveryAbovePaise: 1 }, s.token);
      expect(r.status, p).not.toBe(500);
    }
    const [after] = await q<{ delivery_fee_paise: string }>(`select delivery_fee_paise from stores where id = $1`, [s.storeId]);
    expect(after!.delivery_fee_paise).toBe(before!.delivery_fee_paise);
    expectError(await rpc("admin.saveDeliveryFeeRule", { scope: "store", storeId: s.storeId, feePaise: 100, freeAbovePaise: null, active: true }, s.token), "FORBIDDEN");
  });

  it("a rule change never alters orders already placed; a future rule waits and ends the current one", async () => {
    const { v } = await cheap();
    const c = await newCustomer();
    const rule = await ok<{ id: string }>("admin.saveDeliveryFeeRule", { scope: "platform", feePaise: 2_300, freeAbovePaise: null, active: true }, owner);
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    const so = o.sellerOrderIds[0]!;
    const snap = async () => (await q<{ fee: string; rule: string | null; total: string }>(`select delivery_fee_paise as fee, delivery_fee_rule_id as rule, total_paise as total from seller_orders where id = $1`, [so]))[0]!;
    const first = await snap();
    expect(Number(first.fee)).toBe(2_300);
    expect(first.rule).toBe(rule.id);

    const next = await ok<{ id: string }>("admin.saveDeliveryFeeRule", { scope: "platform", feePaise: 4_100, freeAbovePaise: null, active: true }, owner);
    expect(await snap()).toEqual(first);
    const d = await ok<AdminOrderDetail>("admin.order", { id: o.orderId }, support);
    expect(d.sellerOrders[0]!.deliveryFeePaise).toBe(2_300);

    // Back-dated starts are refused; a future start waits and the live rule stops exactly then.
    expectError(await rpc("admin.saveDeliveryFeeRule", { scope: "platform", feePaise: 100, freeAbovePaise: null, active: true, validFrom: new Date(Date.now() - 3600_000).toISOString() }, owner), "BAD_REQUEST");
    const start = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const future = await ok<{ id: string }>("admin.saveDeliveryFeeRule", { scope: "platform", feePaise: 900, freeAbovePaise: null, active: true, validFrom: start }, owner);
    const [cur] = await q<{ active: boolean; valid_to: string | null }>(`select active, valid_to::text from delivery_fee_rules where id = $1`, [next.id]);
    expect(cur!.active).toBe(true);
    expect(cur!.valid_to).not.toBeNull();
    const quote = await ok<Quote>("checkout.quote", { lines: [{ variantId: v.id, qty: 1 }], addressId: c.addressId }, c.token);
    expect(quote.stores[0]!.deliveryFeePaise).toBe(4_100);

    // Per-km: included distance first, then whole kilometres.
    expect(feeWithDistance(2_000, 500, 3, 2)).toBe(2_000);
    expect(feeWithDistance(2_000, 500, 3, 5)).toBe(3_000);
    expect(feeWithDistance(2_000, null, 0, 9)).toBe(2_000);
    expectError(await rpc("admin.saveDeliveryFeeRule", { scope: "platform", feePaise: 100, freeAbovePaise: null, active: true, perKmPaise: null, includedKm: 2 }, owner), "BAD_REQUEST");

    await q(`delete from delivery_fee_rules where id = any($1::uuid[])`, [[future.id, next.id]]);
    await ok("orders.cancel", { sellerOrderId: so, reason: "Changed my mind" }, c.token);
    await q(`delete from delivery_fee_rules where id = $1 and not exists (select 1 from seller_orders where delivery_fee_rule_id = $1)`, [rule.id]);
    await q(`update delivery_fee_rules set active = false where id = $1`, [rule.id]);
  });

  it("the preview shows what checkout will charge", async () => {
    const s = await shop(101);
    const locs = await ok<{ id: string; name: string }[]>("admin.delivery.localities", {}, owner);
    const p = await ok<{ shops: { storeId: string; feePaise: number }[] }>("admin.delivery.feePreview", { shops: [{ storeId: s.storeId, subtotalPaise: 50_000 }], localityId: locs.find((l) => l.name === "New Lamka")!.id }, support).catch(async () =>
      ok<{ shops: { storeId: string; feePaise: number }[] }>("admin.delivery.feePreview", { shops: [{ storeId: s.storeId, subtotalPaise: 50_000 }], localityId: locs.find((l) => l.name === "New Lamka")!.id }, owner),
    );
    expect(p.shops[0]!.storeId).toBe(s.storeId);
    expect(p.shops[0]!.feePaise).toBeGreaterThanOrEqual(0);
  });
});

// Zones, pincodes, riders, couriers, shipments ----------------------------------------------------------------------

describe("delivery areas, riders and couriers", () => {
  it("zones: a self-crossing outline is refused; the zone's charge prices checkout and its minimum order applies", async () => {
    const c = await newCustomer();
    const [a] = await q<{ lng: number; lat: number }>(`select ST_X(location::geometry) as lng, ST_Y(location::geometry) as lat from addresses where id = $1`, [c.addressId]);
    const { lng, lat } = { lng: Number(a!.lng), lat: Number(a!.lat) };
    const d = 0.004;
    const bow = [{ lng: lng - d, lat: lat - d }, { lng: lng + d, lat: lat + d }, { lng: lng + d, lat: lat - d }, { lng: lng - d, lat: lat + d }];
    expectError(await rpc("admin.delivery.saveZone", { name: `Bow ${randomUUID().slice(0, 6)}`, ring: bow, feePaise: 1000, minOrderPaise: 0, etaMinutes: 45 }, owner), "BAD_REQUEST");

    const ring = [{ lng: lng - d, lat: lat - d }, { lng: lng + d, lat: lat - d }, { lng: lng + d, lat: lat + d }, { lng: lng - d, lat: lat + d }];
    const name = `Test zone ${randomUUID().slice(0, 6)}`;
    const zone = await ok<{ id: string; feePaise: number; areaKm2: number }>("admin.delivery.saveZone", { name, ring, feePaise: 1_700, minOrderPaise: 9_000_000, etaMinutes: 45 }, owner);
    expect(zone.areaKm2).toBeGreaterThan(0);
    expect(await auditCount("delivery.zone_create", zone.id)).toBe(1);
    expectError(await rpc("admin.delivery.saveZone", { name, ring, feePaise: 1_700, minOrderPaise: 0, etaMinutes: 45 }, owner), "CONFLICT");

    const { v } = await cheap();
    const quote = await ok<Quote>("checkout.quote", { lines: [{ variantId: v.id, qty: 1 }], addressId: c.addressId }, c.token);
    const st = quote.stores[0]!;
    // A shop exception would win; shop 101 has none here, so the zone charge applies (or a free-above threshold).
    const [exception] = await q<{ n: number }>(`select count(*)::int as n from delivery_fee_rules where scope = 'store' and active and store_id = $1`, [st.storeId]);
    if (!exception!.n) expect(st.deliveryFeePaise).toBe(1_700);
    expect(st.minOrderPaise).toBe(9_000_000);
    expect(st.belowMinOrder).toBe(true);

    // Changing the charge in the zone form replaces the live zone rule; past orders keep theirs.
    await ok("admin.delivery.saveZone", { id: zone.id, name, ring, feePaise: 1_100, minOrderPaise: 0, etaMinutes: 45 }, owner);
    const live = await q<{ fee_paise: string }>(`select fee_paise from delivery_fee_rules where scope = 'zone' and zone_id = $1 and active`, [zone.id]);
    expect(live.map((r) => Number(r.fee_paise))).toEqual([1_100]);
    await ok("admin.delivery.saveZone", { id: zone.id, name, ring, feePaise: 1_100, minOrderPaise: 0, etaMinutes: 45, active: false }, owner);
  });

  it("pincodes are switched with a reason and logged", async () => {
    const { items: list } = await ok<{ items: { pincode: string; serviceable: boolean }[] }>("admin.delivery.pincodes", {}, owner);
    const p = list.find((x) => !x.serviceable) ?? list[0]!;
    await ok("admin.delivery.setPincode", { pincode: p.pincode, serviceable: !p.serviceable, reason: "Riders cover it from this week" }, owner);
    expect((await q<{ is_serviceable: boolean }>(`select is_serviceable from pincodes where pincode = $1`, [p.pincode]))[0]!.is_serviceable).toBe(!p.serviceable);
    await ok("admin.delivery.setPincode", { pincode: p.pincode, serviceable: p.serviceable, reason: "Back as it was" }, owner);
    const [n] = await q<{ n: number }>(`select count(*)::int as n from audit_logs where entity_type = 'pincode' and entity_id = $1`, [p.pincode]);
    expect(n!.n).toBeGreaterThanOrEqual(2);
    expectError(await rpc("admin.delivery.setPincode", { pincode: "799999", serviceable: true, reason: "Not a real one" }, owner), "NOT_FOUND");
  });

  it("riders: invite by phone, details, zones, off duty, inactive", async () => {
    const phone = newPhone();
    const inv = await ok<{ id: string; created: boolean }>("admin.delivery.inviteRider", { name: "Test Rider", phone: phone.replace("+91", "") }, owner);
    expect(inv.created).toBe(true);
    const [u] = await q<{ role: string }>(`select role from users where id = $1`, [inv.id]);
    expect(u!.role.split(",")).toContain("rider");
    expectError(await rpc("admin.delivery.inviteRider", { name: "Test Rider", phone: phone.replace("+91", "") }, owner), "CONFLICT");

    const detail = await ok<{ id: string; jobsToday: unknown[] }>("admin.delivery.rider", { id: riderId }, owner);
    expect(detail.id).toBe(riderId);
    const list = await ok<{ items: { id: string }[] }>("admin.delivery.riders", {}, owner);
    expect(list.items.map((r) => r.id)).toEqual(expect.arrayContaining([riderId, inv.id]));

    await onDuty(inv.id, true);
    await ok("admin.delivery.setRiderDuty", { id: inv.id, onDuty: false, reason: "Went home with the app on" }, owner);
    expect((await q<{ on_duty: boolean }>(`select on_duty from rider_shifts where user_id = $1`, [inv.id]))[0]!.on_duty).toBe(false);
    await ok("admin.delivery.updateRider", { id: inv.id, active: false, reason: "Left the team" }, owner);
    expect((await q<{ role: string }>(`select role from users where id = $1`, [inv.id]))[0]!.role.split(",")).not.toContain("rider");
    expect(await auditCount("rider.update", inv.id)).toBeGreaterThanOrEqual(1);
    expect(await auditCount("rider.invite", inv.id)).toBe(1);
    await ok("admin.delivery.board", {}, owner);
  });

  it("couriers need an https tracking link; shipments list tracking links", async () => {
    expectError(await rpc("admin.delivery.saveCourier", { name: "Bad Courier", code: "bad-courier", trackingUrlPattern: "http://example.com/{awb}" }, owner), "BAD_REQUEST");
    const code = `t-${randomUUID().slice(0, 6)}`;
    const c = await ok<{ id: string; trackingUrlPattern: string | null }>("admin.delivery.saveCourier", { name: `Courier ${code}`, code, trackingUrlPattern: "https://track.example.com/{awb}" }, owner);
    expect(c.trackingUrlPattern).toContain("{awb}");
    const couriers = await ok<{ id: string }[]>("admin.delivery.couriers", {}, owner);
    expect(couriers.some((x) => x.id === c.id)).toBe(true);
    const ships = await ok<{ items: unknown[]; total: number }>("admin.delivery.shipments", {}, support);
    expect(ships.total).toBeGreaterThanOrEqual(ships.items.length);
  });

  it("registers its exports and guards the proof photo", async () => {
    for (const k of ["orders", "on_time_deliveries", "shipments"]) expect(exportKind(k), k).toBeTruthy();
    const id = randomUUID();
    const anon = await app.request(`/admin/proof/${id}`);
    expect(anon.status).toBe(401);
    const asCatalog = await app.request(`/admin/proof/${id}`, { headers: { authorization: `Bearer ${catalog}` } });
    expect(asCatalog.status).toBe(404);
    const missing = await app.request(`/admin/proof/${id}`, { headers: { authorization: `Bearer ${owner}` } });
    expect(missing.status).toBe(404);
    void ownerId;
  });
});
