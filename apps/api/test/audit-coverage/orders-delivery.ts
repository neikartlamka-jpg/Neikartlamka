import { randomUUID } from "node:crypto";
import { db } from "../../src/db";
import { sendPendingRefunds } from "../../src/jobs";
import { expectBooksAndStockConsistent, newCustomer, newPhone, ok, place, q, signIn, type Customer, type Placed, type Shop, shop } from "../helpers";
import type { Ctx, Group } from "./framework";

/**
 * Orders and delivery (phase2plan.md 4.4, 4.11). Three fresh orders on demo shop 101, each driven to the state its
 * actions need and closed out (cancelled, delivered and refunded, cancelled on request), plus the delivery settings,
 * each changed and then put back. Everything this file adds that would show up elsewhere is removed in teardown.
 */

interface Fx {
  s: Shop;
  variantId: string;
  /** Order C's customer. */
  customer: Customer;
  /** confirmed → accepted by staff, resend, cancel */
  a: Placed;
  /** accepted, given to the rider, picked up, marked delivered, refunded by hand */
  b: Placed;
  /** paid online, accepted and packed, then the customer asks to cancel */
  c: Placed;
  riderId: string;
  riderPhone: string;
  riderToken: string;
  pincode: { pincode: string; serviceable: boolean };
  townBefore: string[];
  expressRow: unknown;
  express: Record<string, unknown>;
  zoneId: string;
  zone: Record<string, unknown>;
  localityId: string;
  courierId: string;
  ruleIdsBefore: string[];
}
const fx = (c: Ctx) => c.fx as Fx;

const MARK = randomUUID().slice(0, 6);
const zoneInput = { name: `Audit zone ${MARK}`, ring: [{ lng: 80.01, lat: 10.01 }, { lng: 80.03, lat: 10.01 }, { lng: 80.03, lat: 10.03 }, { lng: 80.01, lat: 10.03 }], feePaise: 1500, minOrderPaise: 0, etaMinutes: 60 };

export const group: Group = {
  name: "orders-delivery",
  async setup(c) {
    const f = fx(c);
    f.s = await shop(101);
    f.variantId = [...f.s.variants].sort((x, y) => y.available - x.available)[0]!.id;
    // One cash order at a time per customer, so each order has its own.
    f.a = await place(await newCustomer(), [{ variantId: f.variantId, qty: 1 }], "cod");
    f.b = await place(await newCustomer(), [{ variantId: f.variantId, qty: 1 }], "cod");
    f.customer = await newCustomer();
    f.c = await place(f.customer, [{ variantId: f.variantId, qty: 1 }], "online");
    await ok("checkout.simulatePayment", { orderId: f.c.orderId, outcome: "success" }, f.customer.token);
    f.riderPhone = newPhone();
    f.expressRow = (await q<{ value: unknown }>(`select value from settings where key = 'express'`))[0]?.value ?? null;
    f.ruleIdsBefore = (await q<{ id: string }>(`select id from delivery_fee_rules`)).map((r) => r.id);
  },
  steps: [
    // Riders -------------------------------------------------------------------------------------------------------
    {
      path: "admin.delivery.inviteRider",
      input: (c) => ({ name: "Audit Rider", phone: fx(c).riderPhone.replace("+91", "") }),
      after: async (out: { id: string }, c) => {
        fx(c).riderId = out.id;
        fx(c).riderToken = await signIn(fx(c).riderPhone);
      },
    },
    {
      path: "admin.delivery.setRiderDuty",
      input: async (c) => {
        await q(`insert into rider_shifts (user_id, on_duty) values ($1, true) on conflict (user_id) do update set on_duty = true`, [fx(c).riderId]);
        return { id: fx(c).riderId, onDuty: false, reason: "Went home with the app on" };
      },
    },

    // Order A: staff accept it, resend the alert, then cancel ------------------------------------------------------
    { path: "admin.orderTransition", input: (c) => ({ sellerOrderId: fx(c).a.sellerOrderIds[0], to: "accepted" }) },
    { path: "admin.orderActions.resend", input: (c) => ({ sellerOrderId: fx(c).a.sellerOrderIds[0], to: "shop" }) },
    { path: "admin.orderActions.cancel", input: (c) => ({ orderId: fx(c).a.orderId, reason: "Customer asked by phone" }) },

    // Order B: accepted, given to the rider, picked up, marked delivered with cash, part refunded by transfer --------
    {
      path: "admin.assignRider",
      input: async (c) => {
        await ok("seller.orderAction", { id: fx(c).b.sellerOrderIds[0], action: "accept" }, fx(c).s.token);
        return { sellerOrderId: fx(c).b.sellerOrderIds[0], riderUserId: fx(c).riderId, reason: "Nearest rider" };
      },
    },
    {
      path: "admin.orderActions.markDelivered",
      input: async (c) => {
        const so = fx(c).b.sellerOrderIds[0]!;
        for (const action of ["pack", "ready"]) await ok("seller.orderAction", { id: so, action }, fx(c).s.token);
        await ok("rider.pickup", { sellerOrderId: so }, fx(c).riderToken);
        return { sellerOrderId: so, reason: "Rider's phone died", evidence: "Customer confirmed by phone at 4:10 pm", cashCollected: true };
      },
    },
    {
      path: "admin.orderActions.refund",
      input: (c) => ({ sellerOrderId: fx(c).b.sellerOrderIds[0], kind: "amount", amountPaise: 100, reason: "Price match", transferRef: "UPI-AUDIT-1" }),
    },

    // Order C: paid online, packed; the customer asks to cancel and staff approve ----------------------------------
    {
      path: "admin.orderCancelRequestDecision",
      input: async (c) => {
        const so = fx(c).c.sellerOrderIds[0]!;
        for (const action of ["accept", "pack"]) await ok("seller.orderAction", { id: so, action }, fx(c).s.token);
        await ok("orders.requestCancel", { sellerOrderId: so, reason: "Ordered by mistake" }, fx(c).customer.token);
        return { sellerOrderId: so, decision: "approve", note: "Not shipped yet" };
      },
      after: () => sendPendingRefunds(db),
    },

    {
      path: "admin.delivery.updateRider",
      input: (c) => ({ id: fx(c).riderId, active: false, reason: "Left the team" }),
    },

    // Delivery settings: each changed and put back ------------------------------------------------------------------
    {
      path: "admin.delivery.setPincode",
      label: "switch",
      input: async (c) => {
        const { items } = await ok<{ items: { pincode: string; serviceable: boolean }[] }>("admin.delivery.pincodes", {}, c.owner.token);
        const p = items.find((x) => !x.serviceable) ?? items[0]!;
        fx(c).pincode = p;
        return { pincode: p.pincode, serviceable: !p.serviceable, reason: "Riders cover it from this week" };
      },
    },
    {
      path: "admin.delivery.setPincode",
      label: "put back",
      input: (c) => ({ pincode: fx(c).pincode.pincode, serviceable: fx(c).pincode.serviceable, reason: "Back as it was" }),
    },
    {
      path: "admin.delivery.setTownLocalities",
      label: "change",
      input: async (c) => {
        const all = await ok<{ id: string; isExpress: boolean }[]>("admin.delivery.localities", {}, c.owner.token);
        const before = all.filter((l) => l.isExpress).map((l) => l.id);
        fx(c).townBefore = before;
        const ids = before.length ? before.slice(0, -1) : [all[0]!.id];
        return { ids, reason: "Testing the town boundary" };
      },
    },
    {
      path: "admin.delivery.setTownLocalities",
      label: "put back",
      input: (c) => ({ ids: fx(c).townBefore, reason: "Back as it was" }),
    },
    {
      path: "admin.delivery.saveExpressSettings",
      label: "change",
      input: async (c) => {
        const { updatedAt: _a, updatedBy: _b, ...cur } = await ok<Record<string, unknown>>("admin.delivery.expressSettings", {}, c.owner.token);
        fx(c).express = cur;
        const atRisk = cur.atRiskMinutes as number;
        return { ...cur, atRiskMinutes: atRisk === 59 ? 58 : atRisk + 1 };
      },
    },
    { path: "admin.delivery.saveExpressSettings", label: "put back", input: (c) => fx(c).express },
    {
      path: "admin.delivery.saveZone",
      label: "create",
      input: () => zoneInput,
      after: (out: Record<string, unknown> & { id: string }, c) => {
        fx(c).zoneId = out.id;
      },
    },
    { path: "admin.delivery.saveZone", label: "switch off", input: (c) => ({ ...zoneInput, id: fx(c).zoneId, active: false }) },
    {
      path: "admin.delivery.addLocality",
      input: () => ({ name: `Audit Veng ${MARK}`, pincode: "795006", lng: 93.7, lat: 24.34, isExpress: false }),
      after: (out: { id: string }, c) => {
        fx(c).localityId = out.id;
      },
    },
    {
      path: "admin.delivery.saveCourier",
      input: () => ({ name: `Audit Courier ${MARK}`, code: `audit-${MARK}`, trackingUrlPattern: "https://track.example.com/{awb}" }),
      after: (out: { id: string }, c) => {
        fx(c).courierId = out.id;
      },
    },
  ],
  async teardown(c) {
    const f = fx(c);
    if (f.expressRow === null) await q(`delete from settings where key = 'express'`);
    else await q(`update settings set value = $1 where key = 'express'`, [JSON.stringify(f.expressRow)]);
    if (f.riderId) await q(`delete from rider_shifts where user_id = $1`, [f.riderId]);
    if (f.courierId) await q(`delete from couriers where id = $1`, [f.courierId]).catch(() => undefined);
    if (f.localityId) await q(`delete from localities where id = $1`, [f.localityId]).catch(() => undefined);
    if (f.zoneId) {
      await q(`delete from delivery_fee_rules where zone_id = $1 and not (id = any($2::uuid[]))`, [f.zoneId, f.ruleIdsBefore]).catch(() => undefined);
      await q(`delete from delivery_zones where id = $1`, [f.zoneId]).catch(() => undefined);
    }
    await sendPendingRefunds(db);
    await expectBooksAndStockConsistent();
  },
};
