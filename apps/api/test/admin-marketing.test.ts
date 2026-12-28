import { randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  AdminAdRow,
  AdminCouponDetail,
  AdminCouponRow,
  AdminOfferDetail,
  AdminOfferRow,
  AdminBannerRow,
  CouponInput,
  HomeBanner,
  ProductCard,
  ProductDetail,
  Quote,
  SpecialOfferInput,
  StoreCard,
} from "@toumun/contracts";
import { app } from "../src/app";
import { db } from "../src/db";
import { expireUnpaidOrders } from "../src/jobs";
import { flushAdEvents, resetAdEventsForTests } from "../src/lib/ad-events";
import { resetHomeLayoutForTests } from "../src/modules/catalog/home-layout";
import {
  expectBooksAndStockConsistent,
  expectError,
  journals,
  localityId,
  newCustomer,
  newPhone,
  ok,
  ORIGIN,
  place,
  q,
  rpc,
  shop,
  signIn,
  type Customer,
  type Shop,
} from "./helpers";

/**
 * Admin Marketing (phase2plan.md 4.9): coupons and every limit enforced through the real checkout, seller offers ended
 * early, NEIKart-funded special offers (priced at checkout, paid for by the platform) and paid advertisements with
 * their view and click counters. Every procedure needs marketing.manage; every change is audited.
 */

const OWNER_PHONE = "+919800000300"; // admin,superadmin
const NEW_LAMKA = { lng: 93.6911, lat: 24.3378, pincode: "795006", locality: "New Lamka" };

async function staff(role: string) {
  const phone = newPhone();
  const token = await signIn(phone);
  const [u] = await q<{ id: string }>(`update users set role = $1, name = $2 where phone_number = $3 returning id`, [role, `Test ${role}`, phone]);
  return { token, id: u!.id };
}

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const ahead = (ms: number) => new Date(Date.now() + ms).toISOString();
const DAY = 86_400_000;
const newCode = (p: string) => `${p}${randomInt(100_000, 999_999)}`;

const lastAudit = async (action: string, entityId: string) =>
  (
    await q<{ actor_id: string; actor_role: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; reason: string | null }>(
      `select actor_id, actor_role, before, after, reason from audit_logs where action = $1 and entity_id = $2 order by seq desc limit 1`,
      [action, entityId],
    )
  )[0];

let owner: string;
let ownerId: string;
let catalog: Awaited<ReturnType<typeof staff>>;
let admin: Awaited<ReturnType<typeof staff>>;
let support: Awaited<ReturnType<typeof staff>>;
let finance: Awaited<ReturnType<typeof staff>>;
let grocer: Shop; // 101: grocery
let gadgets: Shop; // 103: electronics
let beauty: Shop; // 105
let farm: Shop; // 107
let books: Shop; // 108
let chilli: Shop["variants"][number]; // ₹99, grocery.spices
let tea: Shop["variants"][number]; // ₹199, grocery.tea_honey
let bulb: Shop["variants"][number]; // ₹349, electronics.lighting

const couponIn = (over: Partial<CouponInput> = {}): CouponInput => ({
  code: newCode("T"),
  title: "Test coupon",
  type: "flat",
  value: 2_000,
  maxDiscountPaise: null,
  minOrderPaise: 0,
  fundedBy: "platform",
  scope: "all",
  categoryPath: null,
  storeId: null,
  limitTotal: null,
  limitPerUser: 5,
  limitPerPhone: null,
  limitPerDevice: null,
  validFrom: ago(60_000),
  validTo: null,
  ...over,
});
const saveCoupon = (over: Partial<CouponInput> = {}, id?: string) =>
  ok<AdminCouponRow>("admin.couponSave", { ...(id ? { id } : {}), coupon: couponIn(over) }, owner);

const quote = (c: Customer, lines: { variantId: string; qty: number }[], extra: Record<string, unknown> = {}) =>
  ok<Quote>("checkout.quote", { lines, paymentMethod: "online", addressId: c.addressId, ...extra }, c.token);

async function paidOrder(c: Customer, lines: { variantId: string; qty: number }[], extra: Record<string, unknown> = {}) {
  const p = await place(c, lines, "online", extra);
  await ok("checkout.simulatePayment", { orderId: p.orderId, outcome: "success" }, c.token);
  return p;
}

/** Placing with a code that no longer applies is refused (CONFLICT, with the reason) and records nothing. */
async function expectPlaceRefused(c: Customer, lines: { variantId: string; qty: number }[], code: string, reason: string) {
  const before = await q(`select count(*)::int as n from coupon_redemptions r join coupons cp on cp.id = r.coupon_id where cp.code = $1`, [code]);
  const r = await rpc("checkout.place", { lines, paymentMethod: "online", addressId: c.addressId, couponCode: code, idempotencyKey: `refuse-${randomInt(1e8, 1e9)}` }, c.token);
  expectError(r, "CONFLICT");
  expect(r.message).toContain(reason);
  expect(await q(`select count(*)::int as n from coupon_redemptions r join coupons cp on cp.id = r.coupon_id where cp.code = $1`, [code])).toEqual(before);
}

/** A second address for this customer, with someone else's phone number on it. */
async function addressWithPhone(c: Customer, phone: string): Promise<Customer> {
  const a = await ok<{ id: string }>(
    "account.addAddress",
    { name: "Shared Phone", phone, line1: "House 9, Test Lane", landmark: "Near the market", localityId: await localityId() },
    c.token,
  );
  return { ...c, addressId: a.id };
}

/** The same call the apps make: a header instead of a body field. */
async function rpcHeaders<T>(path: string, input: unknown, token: string, headers: Record<string, string>) {
  const res = await app.request(`/rpc/${path.split(".").join("/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, authorization: `Bearer ${token}`, ...headers },
    body: JSON.stringify({ json: input }),
  });
  const parsed = (await res.json()) as { json: T };
  return { status: res.status, body: parsed.json };
}

beforeAll(async () => {
  resetHomeLayoutForTests();
  resetAdEventsForTests();
  owner = await signIn(OWNER_PHONE);
  ownerId = (await ok<{ id: string }>("account.me", {}, owner)).id;
  [catalog, admin, support, finance] = [await staff("catalog"), await staff("admin"), await staff("support"), await staff("finance")];
  [grocer, gadgets, beauty, farm, books] = [await shop(101), await shop(103), await shop(105), await shop(107), await shop(108)];
  chilli = grocer.variants.find((v) => v.title === "Dried king chilli")!;
  tea = grocer.variants.find((v) => v.title === "Hill orthodox tea, loose leaf")!;
  bulb = gadgets.variants.find((v) => v.title.startsWith("LED bulb"))!;
  expect(chilli.pricePaise).toBe(9_900);
  expect(tea.pricePaise).toBe(19_900);
  expect(bulb).toBeTruthy();
  // Plenty of stock: this file places many small orders.
  startedAt = (await q<{ now: Date }>(`select now()`))[0]!.now;
  await q(`update inventory set on_hand = on_hand + 100 where variant_id = any($1::uuid[])`, [[chilli.id, tea.id, bulb.id]]);
});
/** When this file started (database clock): coupons made after it are switched off again in afterAll. */
let startedAt: Date;

afterAll(async () => {
  // Leave prices and the home page as they were for the files that run after this one.
  await q(`update special_offers set status = 'ended', ends_at = least(ends_at, greatest(now(), starts_at + interval '1 second'))`);
  await q(`update ad_placements set status = 'cancelled' where status in ('scheduled', 'active', 'paused')`);
  await q(`update coupons set is_active = false where code like 'T%' and code not in ('LAMKA50', 'PUAN10', 'FIRSTFREE')`);
  await q(`update coupons set is_active = false where created_at >= $1`, [startedAt]);
  // The extra stock goes back off the shared demo shelves (whatever of it is still free).
  await q(`update inventory set on_hand = on_hand - least(100, on_hand - reserved) where variant_id = any($1::uuid[])`, [[chilli.id, tea.id, bulb.id]]);
  await q(`delete from promotions where store_id = $1`, [farm.storeId]);
  await expectBooksAndStockConsistent();
});

// Roles -------------------------------------------------------------------------------------------------------------

describe("who may use Marketing", () => {
  const reads: [string, unknown][] = [
    ["admin.coupons", {}],
    ["admin.offers", {}],
    ["admin.ads", {}],
    ["admin.marketingLookups", {}],
    ["admin.marketingProducts", { q: "rice" }],
  ];

  it("the catalogue manager, admins and the owner may; support and finance may not; guests must sign in", async () => {
    for (const [path, input] of reads) {
      for (const who of [catalog.token, admin.token, owner]) expect((await rpc(path, input, who)).status, `${path}`).toBe(200);
      expectError(await rpc(path, input, support.token), "FORBIDDEN");
      expectError(await rpc(path, input, finance.token), "FORBIDDEN");
      expectError(await rpc(path, input, (await newCustomer()).token), "FORBIDDEN");
      expectError(await rpc(path, input, null), "UNAUTHORIZED");
    }
  });

  it("support and finance can't change anything either (nothing is written)", async () => {
    const code = newCode("TF");
    for (const who of [support.token, finance.token]) {
      expectError(await rpc("admin.couponSave", { coupon: couponIn({ code }) }, who), "FORBIDDEN");
      expectError(
        await rpc(
          "admin.offerSave",
          { offer: { title: "Nope", kind: "flat", value: 500, maxDiscountPaise: null, target: "products", productIds: [chilli.productId], categoryId: null, startsAt: ago(1000), endsAt: ahead(DAY) } },
          who,
        ),
        "FORBIDDEN",
      );
      expectError(await rpc("admin.promotionEnd", { id: chilli.productId, reason: "Not allowed" }, who), "FORBIDDEN");
    }
    expectError(await rpc("admin.couponSave", { coupon: couponIn({ code }) }, null), "UNAUTHORIZED");
    expect(await q(`select 1 from coupons where code = $1`, [code])).toEqual([]);
  });

  it("the catalogue manager's changes are audited under their own name and role", async () => {
    const c = await ok<AdminCouponRow>("admin.couponSave", { coupon: couponIn({ title: "By catalogue" }) }, catalog.token);
    const a = await lastAudit("coupon.create", c.id);
    expect(a).toMatchObject({ actor_id: catalog.id, actor_role: "catalog" });
    await ok("admin.couponArchive", { id: c.id, archived: true }, admin.token);
    expect(await lastAudit("coupon.archive", c.id)).toMatchObject({ actor_id: admin.id, actor_role: "admin" });
  });
});

// Coupons: admin ---------------------------------------------------------------------------------------------------

describe("coupons: validation", () => {
  const bad = async (over: Partial<CouponInput>) => expectError(await rpc("admin.couponSave", { coupon: couponIn(over) }, owner), "BAD_REQUEST");

  it("rejects bad codes and impossible amounts", async () => {
    await bad({ code: "AB" }); // too short
    await bad({ code: "BAD CODE" });
    await bad({ code: "BAD_CODE" });
    await bad({ code: "TOO-LONG-CODE-1234567" });
    await bad({ type: "percent", value: 10_001 }); // over 100%
    await bad({ type: "percent", value: 9_500 }); // over the 90% cap
    await bad({ type: "percent", value: 50 }); // under 1%
    await bad({ type: "flat", value: 50 }); // under ₹1
    await bad({ type: "free_delivery", value: 100 });
    await bad({ type: "flat", value: 2_000, maxDiscountPaise: 1_000 }); // a maximum only for percent coupons
    await bad({ type: "free_delivery", value: 0, maxDiscountPaise: 1_000 });
  });

  it("rejects scopes without their target, shop-paid coupons outside the shop, and dates the wrong way round", async () => {
    await bad({ fundedBy: "seller" }); // a shop can only pay for its own items
    await bad({ fundedBy: "seller", scope: "category", categoryPath: "grocery" });
    await bad({ scope: "seller", storeId: null });
    await bad({ scope: "category", categoryPath: null });
    await bad({ scope: "all", categoryPath: "grocery" });
    await bad({ scope: "all", storeId: grocer.storeId });
    await bad({ validFrom: ago(0), validTo: ago(DAY) });
    await bad({ validFrom: ahead(DAY), validTo: ahead(DAY) });
    await bad({ limitTotal: 2, limitPerUser: 3 });
    await bad({ scope: "category", categoryPath: "Grocery & staples" });
  });

  it("accepts lower-case codes as upper case, and refuses taken codes and unknown targets", async () => {
    const code = newCode("tlow");
    const c = await saveCoupon({ code });
    expect(c.code).toBe(code.toUpperCase());
    expectError(await rpc("admin.couponSave", { coupon: couponIn({ code: code.toUpperCase() }) }, owner), "CONFLICT");
    expectError(await rpc("admin.couponSave", { coupon: couponIn({ scope: "category", categoryPath: "no_such_category" }) }, owner), "BAD_REQUEST");
    expectError(
      await rpc("admin.couponSave", { coupon: couponIn({ scope: "seller", storeId: "01a2ad9c-0000-7000-8000-000000000000", fundedBy: "seller" }) }, owner),
      "BAD_REQUEST",
    );
    // A shop-paid coupon on that shop's items is fine.
    const s = await saveCoupon({ scope: "seller", storeId: grocer.storeId, fundedBy: "seller" });
    expect(s).toMatchObject({ scope: "seller", storeId: grocer.storeId, storeName: grocer.name, fundedBy: "seller" });
    // Percent coupons keep their maximum.
    const p = await saveCoupon({ type: "percent", value: 1_500, maxDiscountPaise: 5_000 });
    expect(p).toMatchObject({ type: "percent", value: 1_500, maxDiscountPaise: 5_000 });
  });
});

describe("coupons: lifecycle, audit and state", () => {
  it("create, edit, pause, resume, archive and restore: each is audited with before, after and reason", async () => {
    const c = await saveCoupon({ title: "Christmas ₹20 off" });
    expect(c).toMatchObject({ state: "active", isActive: true, archivedAt: null, uses: 0 });
    const created = await lastAudit("coupon.create", c.id);
    expect(created).toMatchObject({ actor_id: ownerId, before: null });
    expect(created!.after).toMatchObject({ code: c.code, title: "Christmas ₹20 off" });

    const edited = await saveCoupon({ code: c.code, title: "Christmas ₹25 off", value: 2_500 }, c.id);
    expect(edited).toMatchObject({ title: "Christmas ₹25 off", value: 2_500 });
    const upd = await lastAudit("coupon.update", c.id);
    expect(upd!.before).toMatchObject({ title: "Christmas ₹20 off", value: 2_000 });
    expect(upd!.after).toMatchObject({ title: "Christmas ₹25 off", value: 2_500 });

    expectError(await rpc("admin.couponSetActive", { id: c.id, active: false, reason: "x" }, owner), "BAD_REQUEST"); // reason too short
    const paused = await ok<AdminCouponRow>("admin.couponSetActive", { id: c.id, active: false, reason: "Budget used up" }, owner);
    expect(paused).toMatchObject({ isActive: false, state: "paused" });
    expect(await lastAudit("coupon.pause", c.id)).toMatchObject({ before: { isActive: true }, after: { isActive: false }, reason: "Budget used up" });

    const resumed = await ok<AdminCouponRow>("admin.couponSetActive", { id: c.id, active: true }, owner);
    expect(resumed.state).toBe("active");
    expect(await lastAudit("coupon.resume", c.id)).toMatchObject({ after: { isActive: true }, reason: null });

    const archived = await ok<AdminCouponRow>("admin.couponArchive", { id: c.id, archived: true }, owner);
    expect(archived.state).toBe("archived");
    expect(archived.archivedAt).not.toBeNull();
    expect((await lastAudit("coupon.archive", c.id))!.after).toMatchObject({ archivedAt: archived.archivedAt });
    // Archived coupons can't be paused or resumed until restored.
    expectError(await rpc("admin.couponSetActive", { id: c.id, active: false }, owner), "CONFLICT");

    const restored = await ok<AdminCouponRow>("admin.couponArchive", { id: c.id, archived: false }, owner);
    expect(restored).toMatchObject({ state: "active", archivedAt: null });
    expect(await lastAudit("coupon.restore", c.id)).toMatchObject({ after: { archivedAt: null } });

    const detail = await ok<AdminCouponDetail>("admin.coupon", { id: c.id }, owner);
    expect(detail.history.map((h) => h.action)).toEqual(
      expect.arrayContaining(["coupon.create", "coupon.update", "coupon.pause", "coupon.resume", "coupon.archive", "coupon.restore"]),
    );
    expect(detail.history.find((h) => h.action === "coupon.pause")?.reason).toBe("Budget used up");
    expect(detail.locked).toBe(false);

    expectError(await rpc("admin.coupon", { id: "01a2ad9c-0000-7000-8000-000000000000" }, owner), "NOT_FOUND");
  });

  it("works out each coupon's state; the list hides archived ones unless asked and counts every state", async () => {
    const p = newCode("ST");
    const active = await saveCoupon({ code: `${p}-A` });
    const scheduled = await saveCoupon({ code: `${p}-S`, validFrom: ahead(DAY) });
    const expired = await saveCoupon({ code: `${p}-E`, validFrom: ago(2 * DAY), validTo: ago(DAY) });
    const paused = await saveCoupon({ code: `${p}-P` });
    await ok("admin.couponSetActive", { id: paused.id, active: false }, owner);
    const archived = await saveCoupon({ code: `${p}-X` });
    await ok("admin.couponArchive", { id: archived.id, archived: true }, owner);
    // A coupon whose every use is taken (a use recorded on a real order below, in "limitTotal").
    expect(scheduled.state).toBe("scheduled");
    expect(expired.state).toBe("expired");

    const list = await ok<{ items: AdminCouponRow[]; counts: Record<string, number> }>("admin.coupons", { q: p }, owner);
    expect(Object.fromEntries(list.items.map((c) => [c.code, c.state]))).toEqual({
      [`${p}-A`]: "active",
      [`${p}-S`]: "scheduled",
      [`${p}-E`]: "expired",
      [`${p}-P`]: "paused",
    });
    expect(list.counts).toEqual({ active: 1, scheduled: 1, paused: 1, expired: 1, used_up: 0, archived: 1 });
    const onlyArchived = await ok<{ items: AdminCouponRow[] }>("admin.coupons", { q: p, state: "archived" }, owner);
    expect(onlyArchived.items.map((c) => c.id)).toEqual([archived.id]);
    const onlyPaused = await ok<{ items: AdminCouponRow[] }>("admin.coupons", { q: p, state: "paused" }, owner);
    expect(onlyPaused.items.map((c) => c.id)).toEqual([paused.id]);
    expect(active.state).toBe("active");
  });
});

// Coupons at checkout ----------------------------------------------------------------------------------------------

describe("coupons at checkout: every limit through the real quote and place", () => {
  const one = () => [{ variantId: chilli.id, qty: 1 }];

  it("limitTotal: stops after the last use; failed and cancelled-unpaid orders give their use back; the report counts real uses", async () => {
    const cp = await saveCoupon({ title: "Two uses only", limitTotal: 2, limitPerUser: 1, value: 2_000 });
    const [c1, c2, c3, c4, c5] = [await newCustomer(), await newCustomer(), await newCustomer(), await newCustomer(), await newCustomer()];

    const q1 = await quote(c1, one(), { couponCode: cp.code });
    expect(q1).toMatchObject({ couponCode: cp.code, couponDiscountPaise: 2_000, couponMessage: null });
    const o1 = await paidOrder(c1, one(), { couponCode: cp.code });
    expect(o1.totalPaise).toBe(q1.totalPaise);

    // c2: an online order whose payment never completes: cancelled by the unpaid-order job, use given back.
    const o2 = await place(c2, one(), "online", { couponCode: cp.code });
    await ok("checkout.simulatePayment", { orderId: o2.orderId, outcome: "failure" }, c2.token);
    await q(`update seller_orders set created_at = now() - interval '20 minutes' where order_id = $1`, [o2.orderId]);
    expect(await expireUnpaidOrders(db)).toBeGreaterThanOrEqual(1);
    // c3: the customer cancels before paying.
    const o3 = await place(c3, one(), "online", { couponCode: cp.code });
    await ok("orders.cancel", { sellerOrderId: o3.sellerOrderIds[0], reason: "Changed my mind" }, c3.token);
    // A payment the provider marked failed doesn't count either.
    const o4 = await place(c4, one(), "online", { couponCode: cp.code });
    await q(`update orders set payment_status = 'failed' where id = $1`, [o4.orderId]);

    expect(await q(`select count(*)::int as n from coupon_redemptions where coupon_id = $1`, [cp.id])).toEqual([{ n: 4 }]);
    let row = await ok<AdminCouponDetail>("admin.coupon", { id: cp.id }, owner);
    expect(row).toMatchObject({ uses: 1, state: "active", locked: true });

    // So the second real use is still there.
    const o5 = await paidOrder(c5, one(), { couponCode: cp.code });
    row = await ok<AdminCouponDetail>("admin.coupon", { id: cp.id }, owner);
    expect(row.state).toBe("used_up");
    expect(row.report).toMatchObject({ uses: 2, customers: 2, discountPaise: 4_000, ordersPaise: o1.totalPaise + o5.totalPaise });
    expect(row.report.recent.map((r) => r.orderNo).sort()).toEqual([o1.orderNo, o5.orderNo].sort());
    expect(row.report.recent.every((r) => r.discountPaise === 2_000 && !r.customerName.includes(" "))).toBe(true); // first name only
    expect(row.report.byDay).toHaveLength(30);
    expect(row.report.byDay.at(-1)).toMatchObject({ uses: 2, discountPaise: 4_000 });
    expect(row.report.byDay.slice(0, -1).every((d) => d.uses === 0)).toBe(true);
    const listed = (await ok<{ items: AdminCouponRow[] }>("admin.coupons", { q: cp.code }, owner)).items[0]!;
    expect(listed).toMatchObject({ uses: 2, discountPaise: 4_000, state: "used_up" });

    // Fully used: the quote says so, and placing anyway is refused with the reason (nobody pays more than they saw).
    const c6 = await newCustomer();
    const q6 = await quote(c6, one(), { couponCode: cp.code });
    expect(q6).toMatchObject({ couponCode: null, couponDiscountPaise: 0, couponMessage: "This code has been fully used." });
    await expectPlaceRefused(c6, one(), cp.code, "This code has been fully used.");
    // c2 and c3 (whose uses were given back) can't get past the total either.
    expect((await quote(c2, one(), { couponCode: cp.code })).couponMessage).toBe("This code has been fully used.");
  });

  it("a used coupon's code, type and who pays are locked; its title and limits can still change", async () => {
    const cp = await saveCoupon({ title: "Lock me" });
    const c = await newCustomer();
    await paidOrder(c, one(), { couponCode: cp.code });
    const base = { code: cp.code, title: "Lock me" };
    expectError(await rpc("admin.couponSave", { id: cp.id, coupon: couponIn({ ...base, code: newCode("TL") }) }, owner), "CONFLICT");
    expectError(await rpc("admin.couponSave", { id: cp.id, coupon: couponIn({ ...base, type: "percent", value: 1_000 }) }, owner), "CONFLICT");
    expectError(
      await rpc("admin.couponSave", { id: cp.id, coupon: couponIn({ ...base, fundedBy: "seller", scope: "seller", storeId: grocer.storeId }) }, owner),
      "CONFLICT",
    );
    const edited = await saveCoupon({ ...base, title: "Locked but renamed", limitPerUser: 3 }, cp.id);
    expect(edited).toMatchObject({ code: cp.code, title: "Locked but renamed", limitPerUser: 3, uses: 1 });
    expect((await ok<AdminCouponDetail>("admin.coupon", { id: cp.id }, owner)).locked).toBe(true);
  });

  it("limitPerUser: one customer can't use it twice", async () => {
    const cp = await saveCoupon({ limitPerUser: 1 });
    const c = await newCustomer();
    await paidOrder(c, one(), { couponCode: cp.code });
    const again = await quote(c, one(), { couponCode: cp.code });
    expect(again).toMatchObject({ couponCode: null, couponDiscountPaise: 0, couponMessage: "You've already used this code." });
    // Someone else still can.
    expect((await quote(await newCustomer(), one(), { couponCode: cp.code })).couponDiscountPaise).toBe(2_000);
  });

  it("limitPerPhone: a second account delivering to the same phone number can't use it again", async () => {
    const cp = await saveCoupon({ limitPerPhone: 1 });
    const first = await newCustomer();
    await paidOrder(first, one(), { couponCode: cp.code });
    expect(await q(`select phone from coupon_redemptions where coupon_id = $1`, [cp.id])).toEqual([{ phone: first.phone.slice(-10) }]);

    const other = await newCustomer();
    expect((await quote(other, one(), { couponCode: cp.code })).couponDiscountPaise).toBe(2_000); // own phone: fine
    const samePhone = await addressWithPhone(other, first.phone);
    const r = await quote(samePhone, one(), { couponCode: cp.code });
    expect(r).toMatchObject({ couponCode: null, couponDiscountPaise: 0, couponMessage: "This code has already been used with this phone number." });
    await expectPlaceRefused(samePhone, one(), cp.code, "This code has already been used with this phone number.");
  });

  it("limitPerDevice: the same browser or app install can't use it from another account (body field or x-device-id header)", async () => {
    const cp = await saveCoupon({ limitPerDevice: 1 });
    const device = `dev-${randomInt(1e8, 1e9)}`;
    const first = await newCustomer();
    await paidOrder(first, one(), { couponCode: cp.code, deviceId: device });
    expect(await q(`select device_id from coupon_redemptions where coupon_id = $1`, [cp.id])).toEqual([{ device_id: device }]);

    const other = await newCustomer();
    const byBody = await quote(other, one(), { couponCode: cp.code, deviceId: device });
    expect(byBody).toMatchObject({ couponDiscountPaise: 0, couponMessage: "This code has already been used on this device." });
    const byHeader = await rpcHeaders<Quote>(
      "checkout.quote",
      { lines: one(), paymentMethod: "online", addressId: other.addressId, couponCode: cp.code },
      other.token,
      { "x-device-id": device },
    );
    expect(byHeader.status).toBe(200);
    expect(byHeader.body).toMatchObject({ couponDiscountPaise: 0, couponMessage: "This code has already been used on this device." });
    // Another device is fine; a malformed (or missing) id can't be checked, so the code is refused with the reason.
    expect((await quote(other, one(), { couponCode: cp.code, deviceId: `dev-${randomInt(1e8, 1e9)}` })).couponDiscountPaise).toBe(2_000);
    const bad = await rpcHeaders<Quote>("checkout.quote", { lines: one(), paymentMethod: "online", addressId: other.addressId, couponCode: cp.code }, other.token, {
      "x-device-id": "bad id!",
    });
    expect(bad.body).toMatchObject({
      couponDiscountPaise: 0,
      couponMessage: "This code needs the NEIKart app or website to check it. Update the app and try again.",
    });

    // Placing with the used device in the header is refused with the reason; no order is made.
    const before = await q(`select count(*)::int as n from orders where user_id = (select user_id from sessions where token = $1)`, [other.token]);
    const placed = await rpcHeaders<{ orderId: string }>(
      "checkout.place",
      { lines: one(), paymentMethod: "online", addressId: other.addressId, couponCode: cp.code, idempotencyKey: `test-dev-${randomInt(1e8, 1e9)}` },
      other.token,
      { "x-device-id": device },
    );
    expect(placed.status).toBe(409);
    expect(JSON.stringify(placed.body)).toContain("This code has already been used on this device.");
    expect(await q(`select count(*)::int as n from orders where user_id = (select user_id from sessions where token = $1)`, [other.token])).toEqual(before);
  });

  it("minimum order, maximum discount and the coupon's dates", async () => {
    const c = await newCustomer();
    const min = await saveCoupon({ minOrderPaise: 20_000 });
    expect((await quote(c, one(), { couponCode: min.code })).couponMessage).toBe("Add items worth ₹101 more to use this code.");
    expect((await quote(c, [{ variantId: chilli.id, qty: 3 }], { couponCode: min.code })).couponDiscountPaise).toBe(2_000);

    const capped = await saveCoupon({ type: "percent", value: 5_000, maxDiscountPaise: 1_500 });
    const r = await quote(c, [{ variantId: chilli.id, qty: 2 }], { couponCode: capped.code });
    expect(r.couponDiscountPaise).toBe(1_500); // 50% of ₹198 would be ₹99
    const uncapped = await saveCoupon({ type: "percent", value: 1_000 });
    expect((await quote(c, [{ variantId: chilli.id, qty: 2 }], { couponCode: uncapped.code })).couponDiscountPaise).toBe(1_980);

    const later = await saveCoupon({ validFrom: ahead(DAY) });
    expect(await quote(c, one(), { couponCode: later.code })).toMatchObject({ couponDiscountPaise: 0, couponCode: null, couponMessage: "This code isn't active yet." });
    const over = await saveCoupon({ validFrom: ago(2 * DAY), validTo: ago(60_000) });
    expect(await quote(c, one(), { couponCode: over.code })).toMatchObject({ couponDiscountPaise: 0, couponMessage: "This code has expired." });
    // Placing with an expired code is refused with the reason.
    await expectPlaceRefused(c, one(), over.code, "This code has expired.");
  });

  it("category and shop scopes: only matching items count", async () => {
    const c = await newCustomer();
    const cat = await saveCoupon({ type: "percent", value: 1_000, scope: "category", categoryPath: "grocery" });
    expect(cat).toMatchObject({ scope: "category", categoryPath: "grocery", categoryName: "Grocery & staples" });
    expect((await quote(c, [{ variantId: bulb.id, qty: 1 }], { couponCode: cat.code })).couponMessage).toBe("None of the items in your cart qualify.");
    // Mixed cart: 10% of the grocery item only (₹99 → ₹9.90), not of the bulb.
    const mixed = await quote(c, [{ variantId: chilli.id, qty: 1 }, { variantId: bulb.id, qty: 1 }], { couponCode: cat.code });
    expect(mixed.couponDiscountPaise).toBe(990);

    const sub = await saveCoupon({ scope: "category", categoryPath: "grocery.tea_honey" });
    expect((await quote(c, one(), { couponCode: sub.code })).couponMessage).toBe("None of the items in your cart qualify.");
    expect((await quote(c, [{ variantId: tea.id, qty: 1 }], { couponCode: sub.code })).couponDiscountPaise).toBe(2_000);

    const store = await saveCoupon({ scope: "seller", storeId: grocer.storeId, fundedBy: "seller", value: 3_000 });
    expect((await quote(c, [{ variantId: bulb.id, qty: 1 }], { couponCode: store.code })).couponMessage).toBe("None of the items in your cart qualify.");
    const ok1 = await quote(c, [{ variantId: tea.id, qty: 1 }, { variantId: bulb.id, qty: 1 }], { couponCode: store.code });
    expect(ok1.couponDiscountPaise).toBe(3_000);
    // A shop-paid coupon: the order records it as the shop's, and the books still balance.
    const o = await paidOrder(c, [{ variantId: tea.id, qty: 1 }], { couponCode: store.code });
    expect(await q(`select coupon_code, coupon_funded_by from orders where id = $1`, [o.orderId])).toEqual([{ coupon_code: store.code, coupon_funded_by: "seller" }]);
    const [j] = await journals(o.sellerOrderIds);
    expect(j!.debit).toBe(j!.credit);
    expect(j!.lines.find((l) => l.account === "marketing_expense")?.debit ?? 0).toBe(0);
  });

  it("first-order-only: only before the customer's first order", async () => {
    const cp = await saveCoupon({ scope: "first_order" });
    expect(cp.scope).toBe("first_order");
    const c = await newCustomer();
    expect((await quote(c, one(), { couponCode: cp.code })).couponDiscountPaise).toBe(2_000);
    await paidOrder(c, one());
    expect((await quote(c, one(), { couponCode: cp.code })).couponMessage).toBe("This code is for your first order only.");
  });

  it("paused and archived coupons don't work; restored and resumed ones do again", async () => {
    const cp = await saveCoupon();
    const c = await newCustomer();
    await ok("admin.couponSetActive", { id: cp.id, active: false, reason: "Paused for the test" }, owner);
    expect(await quote(c, one(), { couponCode: cp.code })).toMatchObject({ couponDiscountPaise: 0, couponMessage: "This code has expired." });
    await ok("admin.couponSetActive", { id: cp.id, active: true }, owner);
    expect((await quote(c, one(), { couponCode: cp.code })).couponDiscountPaise).toBe(2_000);

    await ok("admin.couponArchive", { id: cp.id, archived: true }, owner);
    const r = await quote(c, one(), { couponCode: cp.code });
    expect(r.couponDiscountPaise).toBe(0);
    expect(r.problems).toContain(`“${cp.code}” isn't a valid code.`);
    // An archived code stops an order (the quote's problem), so nobody is charged a price they didn't see.
    expectError(await rpc("checkout.place", { lines: one(), paymentMethod: "online", addressId: c.addressId, couponCode: cp.code, idempotencyKey: `test-arch-${randomInt(1e8, 1e9)}` }, c.token), "BAD_REQUEST");
    // The home page's offers list never shows archived or paused coupons.
    const home = await ok<{ offers: { code: string }[] }>("catalog.home", {});
    expect(home.offers.map((o) => o.code)).not.toContain(cp.code);

    await ok("admin.couponArchive", { id: cp.id, archived: false }, owner);
    expect((await quote(c, one(), { couponCode: cp.code })).couponDiscountPaise).toBe(2_000);
  });
});

// Seller offers: end early -----------------------------------------------------------------------------------------

describe("seller offers: the admin ends one early", () => {
  it("ends an approved offer now, with a reason, tells the shop, and the price goes back", async () => {
    const v = farm.variants.find((x) => x.title === "Hill oranges")!;
    const created = await ok<{ id: string; status: string }>(
      "promotions.create",
      { title: "Orange week", kind: "percent", value: 2_000, productIds: [v.productId], startsAt: ago(60_000), endsAt: ahead(7 * DAY) },
      farm.token,
    );
    // Only an approved offer that is running can be ended.
    expectError(await rpc("admin.promotionEnd", { id: created.id, reason: "Not approved yet" }, owner), "CONFLICT");
    await q(`update promotions set status = 'approved' where id = $1`, [created.id]);

    const c = await newCustomer();
    const before = await quote(c, [{ variantId: v.id, qty: 1 }]);
    expect(before.stores[0]!.lines[0]!.unitPricePaise).toBe(v.pricePaise - Math.floor((v.pricePaise * 2_000) / 10_000));

    expectError(await rpc("admin.promotionEnd", { id: created.id, reason: "no" }, owner), "BAD_REQUEST"); // reason required (3+)
    expectError(await rpc("admin.promotionEnd", { id: created.id }, owner), "BAD_REQUEST");
    expect(await ok("admin.promotionEnd", { id: created.id, reason: "Misleading price" }, owner)).toEqual({ status: "ended" });

    const [p] = await q<{ status: string; ended: boolean }>(`select status, ends_at <= now() as ended from promotions where id = $1`, [created.id]);
    expect(p).toEqual({ status: "ended", ended: true });
    const after = await quote(c, [{ variantId: v.id, qty: 1 }]);
    expect(after.offerDiscountPaise).toBe(0);
    expect(after.stores[0]!.lines[0]).toMatchObject({ unitPricePaise: v.pricePaise, offer: null });

    const a = await lastAudit("promotion.end", created.id);
    expect(a).toMatchObject({ actor_id: ownerId, reason: "Misleading price", before: { status: "approved" }, after: { status: "ended" } });
    const told = await q<{ title: string; body: string; channel: string }>(
      `select n.title, n.body, n.channel from notifications n join sellers se on se.owner_user_id = n.user_id
       where se.id = $1 and n.title = 'Offer ended' and n.channel = 'inapp'`,
      [farm.sellerId],
    );
    expect(told).toHaveLength(1);
    expect(told[0]!.body).toContain("Orange week");
    expect(told[0]!.body).toContain("Misleading price");

    // Already ended.
    expectError(await rpc("admin.promotionEnd", { id: created.id, reason: "Again please" }, owner), "CONFLICT");
  });
});

// Special offers ---------------------------------------------------------------------------------------------------

describe("special offers (NEIKart-funded)", () => {
  const offerIn = (over: Partial<SpecialOfferInput> = {}): SpecialOfferInput => ({
    title: "NEIKart Christmas offer",
    kind: "percent",
    value: 1_000,
    maxDiscountPaise: null,
    target: "products",
    productIds: [],
    categoryId: null,
    startsAt: ago(60_000),
    endsAt: ahead(7 * DAY),
    ...over,
  });
  const saveOffer = (over: Partial<SpecialOfferInput> = {}, id?: string) =>
    ok<AdminOfferRow>("admin.offerSave", { ...(id ? { id } : {}), offer: offerIn(over) }, owner);
  const unitPrice = async (variantId: string) => (await quote(await newCustomer(), [{ variantId, qty: 1 }])).stores[0]!.lines[0]!;

  it("validates the offer", async () => {
    const bad = async (over: Partial<SpecialOfferInput>) => expectError(await rpc("admin.offerSave", { offer: offerIn(over) }, owner), "BAD_REQUEST");
    const lip = beauty.variants.find((x) => x.title === "Tinted lip balm")!;
    await bad({ productIds: [] });
    await bad({ productIds: [lip.productId], value: 9_500 });
    await bad({ productIds: [lip.productId], kind: "flat", value: 500, maxDiscountPaise: 100 });
    await bad({ productIds: [lip.productId], kind: "flat", value: 50 });
    await bad({ target: "category", categoryId: null });
    await bad({ productIds: [lip.productId], startsAt: ahead(DAY), endsAt: ahead(DAY - 1000) });
    await bad({ productIds: ["01a2ad9c-0000-7000-8000-000000000000"] }); // not a live product
    await bad({ target: "category", categoryId: "01a2ad9c-0000-7000-8000-000000000000" });
  });

  it("an offer on chosen products lowers their price on the product page, cards and quote", async () => {
    const lip = beauty.variants.find((x) => x.title === "Tinted lip balm")!;
    const o = await saveOffer({ title: "Lip balm 10% off", productIds: [lip.productId, lip.productId] });
    expect(o).toMatchObject({ state: "live", status: "active", target: "products", productCount: 1 });
    expect(o.preview.map((p) => p.id)).toEqual([lip.productId]);
    expect(await lastAudit("special_offer.create", o.id)).toMatchObject({ actor_id: ownerId, before: null });

    const line = await unitPrice(lip.id);
    expect(line.unitPricePaise).toBe(lip.pricePaise - Math.floor(lip.pricePaise / 10));
    expect(line.offer).toMatchObject({ title: "Lip balm 10% off", unitPriceBeforePaise: lip.pricePaise });
    const [{ slug } = { slug: "" }] = await q<{ slug: string }>(`select slug from products where id = $1`, [lip.productId]);
    const pd = await ok<ProductDetail>("catalog.product", { slug });
    expect(pd.variants.find((x) => x.id === lip.id)).toMatchObject({ pricePaise: lip.pricePaise - Math.floor(lip.pricePaise / 10) });
    expect(pd.variants.find((x) => x.id === lip.id)?.offer?.title).toBe("Lip balm 10% off");

    const detail = await ok<AdminOfferDetail>("admin.offer", { id: o.id }, owner);
    expect(detail.products.map((p) => p.id)).toEqual([lip.productId]);
    expect(detail.history.map((h) => h.action)).toContain("special_offer.create");
  });

  it("an offer on a category covers its products; customers get the best single offer (never both)", async () => {
    const shampoo = beauty.variants.find((x) => x.title === "Mild herbal shampoo")!;
    const [hair] = await q<{ id: string }>(`select id from categories where path = 'beauty.haircare'`);
    const cat = await saveOffer({ title: "Hair care ₹20 off", kind: "flat", value: 2_000, target: "category", categoryId: hair!.id });
    expect(cat).toMatchObject({ target: "category", categoryId: hair!.id, categoryName: "Hair care", state: "live" });
    expect((await unitPrice(shampoo.id)).unitPricePaise).toBe(shampoo.pricePaise - 2_000);

    // A percent offer with a maximum (50%, at most ₹10) saves less than ₹20 off, so the ₹20 stays.
    const capped = await saveOffer({ title: "Half price, max ₹10", kind: "percent", value: 5_000, maxDiscountPaise: 1_000, productIds: [shampoo.productId] });
    const line = await unitPrice(shampoo.id);
    expect(line.unitPricePaise).toBe(shampoo.pricePaise - 2_000);
    expect(line.offer?.title).toBe("Hair care ₹20 off");
    await ok("admin.offerSetStatus", { id: cat.id, action: "pause" }, owner);
    const afterPause = await unitPrice(shampoo.id);
    expect(afterPause.unitPricePaise).toBe(shampoo.pricePaise - 1_000);
    expect(afterPause.offer?.title).toBe("Half price, max ₹10");
    await ok("admin.offerSetStatus", { id: capped.id, action: "end" }, owner);
    expect((await unitPrice(shampoo.id)).unitPricePaise).toBe(shampoo.pricePaise);
    // Other beauty items aren't in the category.
    const cream = beauty.variants.find((x) => x.title === "Daily moisturising cream")!;
    expect((await unitPrice(cream.id)).unitPricePaise).toBe(cream.pricePaise);
  });

  it("platform-funded: the customer pays less, the shop's sale and commission don't change, NEIKart books the cost, and the books balance", async () => {
    const nb = books.variants.find((x) => x.title.startsWith("Ruled notebooks"))!;
    const c1 = await newCustomer();
    const plain = await paidOrder(c1, [{ variantId: nb.id, qty: 1 }]);
    const [before] = await q<{ commission_paise: string; payable_paise: string; subtotal_paise: string }>(
      `select commission_paise, payable_paise, subtotal_paise from seller_orders where id = $1`,
      [plain.sellerOrderIds[0]],
    );

    const o = await saveOffer({ title: "Notebooks 20% off", value: 2_000, productIds: [nb.productId] });
    const off = Math.floor((nb.pricePaise * 2_000) / 10_000);
    const c2 = await newCustomer();
    const q2 = await quote(c2, [{ variantId: nb.id, qty: 1 }]);
    expect(q2.offerDiscountPaise).toBe(off);
    const offered = await paidOrder(c2, [{ variantId: nb.id, qty: 1 }]);
    expect(offered.totalPaise).toBe(plain.totalPaise - off);

    const soId = offered.sellerOrderIds[0]!;
    const [item] = await q<{ unit_price_paise: string; line_total_paise: string; promotion_id: string }>(
      `select unit_price_paise, line_total_paise, promotion_id from order_items where seller_order_id = $1`,
      [soId],
    );
    expect(item).toEqual({ unit_price_paise: String(nb.pricePaise), line_total_paise: String(nb.pricePaise - off), promotion_id: o.id });
    const [after] = await q<{ commission_paise: string; payable_paise: string }>(`select commission_paise, payable_paise from seller_orders where id = $1`, [soId]);
    expect(after!.commission_paise).toBe(before!.commission_paise);
    expect(after!.payable_paise).toBe(before!.payable_paise);

    const [j] = await journals([soId]);
    expect(j!.debit).toBe(j!.credit);
    expect(j!.lines.find((l) => l.account === "marketing_expense")?.debit).toBe(off);
    expect(j!.lines.find((l) => l.account === "gateway_clearing")?.debit).toBe(offered.totalPaise);

    const row = (await ok<{ items: AdminOfferRow[] }>("admin.offers", { q: "Notebooks 20%" }, owner)).items[0]!;
    expect(row).toMatchObject({ id: o.id, units: 1, discountPaise: off });
    await ok("admin.offerSetStatus", { id: o.id, action: "end", reason: "Test finished" }, owner);
  });

  it("pause, resume, end and archive follow the rules", async () => {
    const lip = beauty.variants.find((x) => x.title === "Tinted lip balm")!;
    const o = (await ok<{ items: AdminOfferRow[] }>("admin.offers", { q: "Lip balm 10% off" }, owner)).items[0]!;
    expect(o.state).toBe("live");
    expectError(await rpc("admin.offerArchive", { id: o.id, archived: true }, owner), "CONFLICT"); // live
    expectError(await rpc("admin.offerSetStatus", { id: o.id, action: "resume" }, owner), "CONFLICT"); // not paused

    const paused = await ok<AdminOfferRow>("admin.offerSetStatus", { id: o.id, action: "pause", reason: "Seller asked" }, owner);
    expect(paused).toMatchObject({ state: "paused", status: "paused" });
    expect(await lastAudit("special_offer.pause", o.id)).toMatchObject({ reason: "Seller asked", after: { state: "paused" } });
    expect((await unitPrice(lip.id)).unitPricePaise).toBe(lip.pricePaise);
    expectError(await rpc("admin.offerSetStatus", { id: o.id, action: "pause" }, owner), "CONFLICT");
    // Editing a paused offer keeps it paused.
    const edited = await saveOffer({ title: "Lip balm 10% off", productIds: [lip.productId] }, o.id);
    expect(edited.state).toBe("paused");

    const resumed = await ok<AdminOfferRow>("admin.offerSetStatus", { id: o.id, action: "resume" }, owner);
    expect(resumed.state).toBe("live");
    expect((await unitPrice(lip.id)).unitPricePaise).toBe(lip.pricePaise - Math.floor(lip.pricePaise / 10));

    const ended = await ok<AdminOfferRow>("admin.offerSetStatus", { id: o.id, action: "end", reason: "Stock ran out" }, owner);
    expect(ended).toMatchObject({ state: "ended", status: "ended" });
    expect(new Date(ended.endsAt).getTime()).toBeLessThanOrEqual(Date.now());
    expect((await unitPrice(lip.id)).unitPricePaise).toBe(lip.pricePaise);
    expectError(await rpc("admin.offerSetStatus", { id: o.id, action: "resume" }, owner), "CONFLICT");
    expectError(await rpc("admin.offerSave", { id: o.id, offer: offerIn({ productIds: [lip.productId] }) }, owner), "CONFLICT");

    const archived = await ok<AdminOfferRow>("admin.offerArchive", { id: o.id, archived: true }, owner);
    expect(archived.state).toBe("archived");
    const listed = await ok<{ items: AdminOfferRow[]; counts: Record<string, number> }>("admin.offers", { q: "Lip balm 10% off" }, owner);
    expect(listed.items).toEqual([]);
    expect(listed.counts.archived).toBe(1);
    expectError(await rpc("admin.offerSetStatus", { id: o.id, action: "pause" }, owner), "CONFLICT");
    const restored = await ok<AdminOfferRow>("admin.offerArchive", { id: o.id, archived: false }, owner);
    expect(restored.state).toBe("ended");
    expect(await lastAudit("special_offer.restore", o.id)).toBeTruthy();
  });

  it("a scheduled offer doesn't apply yet and can't be archived until ended", async () => {
    const lip = beauty.variants.find((x) => x.title === "Tinted lip balm")!;
    const o = await saveOffer({ title: "Starts tomorrow", productIds: [lip.productId], startsAt: ahead(DAY), endsAt: ahead(3 * DAY) });
    expect(o).toMatchObject({ state: "scheduled", status: "scheduled" });
    expect((await unitPrice(lip.id)).unitPricePaise).toBe(lip.pricePaise);
    expectError(await rpc("admin.offerArchive", { id: o.id, archived: true }, owner), "CONFLICT");
    const ended = await ok<AdminOfferRow>("admin.offerSetStatus", { id: o.id, action: "end" }, owner);
    expect(ended.state).toBe("ended");
    expect((await ok<AdminOfferRow>("admin.offerArchive", { id: o.id, archived: true }, owner)).state).toBe("archived");
  });
});

// Advertisements ---------------------------------------------------------------------------------------------------

type Home = { banners: HomeBanner[]; sections: { key: string; products: ProductCard[] }[]; shopsNear: StoreCard[] };
const home = (point?: typeof NEW_LAMKA) => ok<Home>("catalog.home", point ? { point } : {});
const allProducts = (h: Home) => h.sections.flatMap((s) => s.products);

describe("paid advertisements", () => {
  let banner: AdminBannerRow;
  let bannerAd: AdminAdRow;
  let productAd: AdminAdRow;
  let shopAd: AdminAdRow;
  let weaves: Shop;
  const adIn = (over: Record<string, unknown>) => ({
    title: "Test advert",
    bannerId: null,
    productId: null,
    sellerId: null,
    brandId: null,
    startsAt: ago(60_000),
    endsAt: ahead(7 * DAY),
    pricePaise: 500_000,
    notes: null,
    ...over,
  });

  beforeAll(async () => {
    weaves = await shop(102);
    banner = await ok<AdminBannerRow>(
      "admin.bannerSave",
      {
        banner: {
          title: "Ad test banner",
          subtitle: null,
          href: "/sellers/zuali-weaves",
          imageKey: null,
          alt: "Woven shawls on a line",
          isSponsored: false,
          pincodes: [],
          localities: [],
          activeFrom: ago(60_000),
          activeTo: null,
        },
      },
      owner,
    );
  });

  it("validates what is advertised", async () => {
    expectError(await rpc("admin.adSave", { ad: adIn({ kind: "banner" }) }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.adSave", { ad: adIn({ kind: "banner", bannerId: banner.id, productId: bulb.productId }) }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.adSave", { ad: adIn({ kind: "featured_product", productId: bulb.productId, endsAt: ago(120_000) }) }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.adSave", { ad: adIn({ kind: "featured_product", productId: "01a2ad9c-0000-7000-8000-000000000000" }) }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.adSave", { ad: adIn({ kind: "featured_seller", sellerId: "01a2ad9c-0000-7000-8000-000000000000" }) }, owner), "BAD_REQUEST");
  });

  it("live banner, product and shop adverts show on the home page as Sponsored, always with their ad id", async () => {
    bannerAd = await ok<AdminAdRow>("admin.adSave", { ad: adIn({ kind: "banner", title: "Zuali banner", bannerId: banner.id }) }, owner);
    productAd = await ok<AdminAdRow>("admin.adSave", { ad: adIn({ kind: "featured_product", title: "Bulb promo", productId: bulb.productId }) }, owner);
    shopAd = await ok<AdminAdRow>("admin.adSave", { ad: adIn({ kind: "featured_seller", title: "Zuali shop", sellerId: weaves.sellerId }) }, owner);
    expect(bannerAd).toMatchObject({ placement: "home_banners", state: "live", status: "active", subject: "Ad test banner", views: 0, clicks: 0 });
    expect(productAd).toMatchObject({ placement: "home_products", state: "live", subject: bulb.title });
    expect(shopAd).toMatchObject({ placement: "home_shops", state: "live", subject: weaves.name });
    expect(productAd.history.map((h) => h.action)).toEqual(["ad_placement.create"]);
    expect((await lastAudit("ad_placement.create", productAd.id))!.after).toMatchObject({ kind: "featured_product", productId: bulb.productId });

    const h = await home(NEW_LAMKA);
    // The banner's own switch says "not sponsored"; a paid banner is labelled anyway.
    expect(h.banners.find((b) => b.title === "Ad test banner")).toMatchObject({ isSponsored: true, adId: bannerAd.id });
    const first = h.sections.find((s) => s.key === "popular")!.products[0]!;
    expect(first).toMatchObject({ id: bulb.productId, isSponsored: true, adId: productAd.id });
    expect(h.shopsNear[0]).toMatchObject({ id: weaves.storeId, isSponsored: true, adId: shopAd.id });
    // Every sponsored item carries an ad id, and no unpaid item claims one.
    for (const item of [...h.banners, ...allProducts(h), ...h.shopsNear]) {
      if ("adId" in item && item.adId) expect(item.isSponsored).toBe(true);
    }
    // Every ad id shown is a live advert of ours (no stale or invented ids).
    const shown = [...h.banners, ...allProducts(h), ...h.shopsNear].flatMap((x) => (x.adId ? [x.adId] : []));
    expect(new Set(shown)).toEqual(new Set([bannerAd.id, productAd.id, shopAd.id]));
    expect(h.shopsNear.filter((s) => s.isSponsored).every((s) => s.adId)).toBe(true);
    // Guests without a point see the paid product too.
    expect(allProducts(await home()).find((p) => p.adId === productAd.id)?.id).toBe(bulb.productId);
  });

  it("counts views and clicks: bots and prefetches ignored, repeats from the same browser dropped, only live adverts gain", async () => {
    const view = (id: string, headers: Record<string, string>) => app.request(`/ads/${id}/v.gif`, { headers });
    const click = (id: string, to: string, headers: Record<string, string> = { "user-agent": "Mozilla/5.0 (Clicker)" }) =>
      app.request(`/ads/${id}/c?to=${encodeURIComponent(to)}`, { headers, redirect: "manual" });
    const A = { "user-agent": "Mozilla/5.0 (Windows NT 10.0) Firefox/133.0" };
    const B = { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/605.1" };

    const r = await view(bannerAd.id, A);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/gif");
    await view(bannerAd.id, A); // the same browser again: dropped
    await view(bannerAd.id, B);
    await view(bannerAd.id, { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" });
    await view(bannerAd.id, { "user-agent": "curl/8.4.0" });
    await view(bannerAd.id, {}); // no user agent
    await view(bannerAd.id, { "user-agent": "Mozilla/5.0 (Prefetcher)", "sec-purpose": "prefetch" });
    expect((await view("not-a-uuid", A)).status).toBe(200);

    const c1 = await click(bannerAd.id, "/sellers/zuali-weaves", A);
    expect(c1.status).toBe(302);
    expect(c1.headers.get("location")).toBe("http://localhost:3000/sellers/zuali-weaves");
    await click(bannerAd.id, "/sellers/zuali-weaves", A); // repeat
    await click(bannerAd.id, "/sellers/zuali-weaves", B);
    await click(bannerAd.id, "/", { "user-agent": "facebookexternalhit/1.1" });

    // A paused advert gains nothing.
    await ok("admin.adSetStatus", { id: productAd.id, action: "pause" }, owner);
    await view(productAd.id, A);
    await click(productAd.id, "/", A);

    await flushAdEvents();
    const ads = await ok<{ items: AdminAdRow[] }>("admin.ads", {}, owner);
    expect(ads.items.find((a) => a.id === bannerAd.id)).toMatchObject({ views: 2, clicks: 2 });
    expect(ads.items.find((a) => a.id === productAd.id)).toMatchObject({ views: 0, clicks: 0 });
    await ok("admin.adSetStatus", { id: productAd.id, action: "resume" }, owner);
  });

  it("the click redirect never leaves the site", async () => {
    const go = async (to: string) =>
      (await app.request(`/ads/${bannerAd.id}/c?to=${encodeURIComponent(to)}`, { headers: { "user-agent": "Mozilla/5.0 (Redirect)" }, redirect: "manual" })).headers.get(
        "location",
      );
    expect(await go("//evil.com")).toBe("http://localhost:3000/");
    expect(await go("//evil.com/path")).toBe("http://localhost:3000/");
    expect(await go("https://evil.com")).toBe("http://localhost:3000/");
    expect(await go("http://evil.com")).toBe("http://localhost:3000/");
    expect(await go("/\\evil.com")).toBe("http://localhost:3000/");
    expect(await go("\\\\evil.com")).toBe("http://localhost:3000/");
    expect(await go("javascript:alert(1)")).toBe("http://localhost:3000/");
    expect(await go("@evil.com")).toBe("http://localhost:3000/");
    expect(await go("/ evil")).toBe("http://localhost:3000/");
    // Raw (not encoded) query values too.
    const raw = await app.request(`/ads/${bannerAd.id}/c?to=//evil.com`, { headers: { "user-agent": "Mozilla/5.0 (Raw)" }, redirect: "manual" });
    expect(raw.headers.get("location")).toBe("http://localhost:3000/");
    const noTo = await app.request(`/ads/${bannerAd.id}/c`, { headers: { "user-agent": "Mozilla/5.0 (Raw)" }, redirect: "manual" });
    expect(noTo.headers.get("location")).toBe("http://localhost:3000/");
    expect(await go("/c/local?x=1")).toBe("http://localhost:3000/c/local?x=1");
  });

  it("paused, scheduled, cancelled and ended adverts don't show", async () => {
    await ok("admin.adSetStatus", { id: productAd.id, action: "pause", reason: "Advertiser asked" }, owner);
    expect(await lastAudit("ad_placement.pause", productAd.id)).toMatchObject({ reason: "Advertiser asked", before: { status: "active" } });
    let h = await home(NEW_LAMKA);
    expect(allProducts(h).some((p) => p.adId === productAd.id)).toBe(false);
    expect(allProducts(h).filter((p) => p.id === bulb.productId).every((p) => !p.isSponsored)).toBe(true);
    expectError(await rpc("admin.adSetStatus", { id: productAd.id, action: "pause" }, owner), "CONFLICT");
    await ok("admin.adSetStatus", { id: productAd.id, action: "resume" }, owner);
    expect(allProducts(await home(NEW_LAMKA)).some((p) => p.adId === productAd.id)).toBe(true);

    const cancelled = await ok<AdminAdRow>("admin.adSetStatus", { id: shopAd.id, action: "cancel", reason: "Not paid" }, owner);
    expect(cancelled.state).toBe("cancelled");
    expectError(await rpc("admin.adSetStatus", { id: shopAd.id, action: "resume" }, owner), "CONFLICT");
    expectError(await rpc("admin.adSave", { id: shopAd.id, ad: adIn({ kind: "featured_seller", sellerId: weaves.sellerId }) }, owner), "CONFLICT");
    h = await home(NEW_LAMKA);
    expect(h.shopsNear.some((s) => s.adId === shopAd.id || s.isSponsored)).toBe(false);

    // Ended by its dates.
    await q(`update ad_placements set starts_at = now() - interval '2 days', ends_at = now() - interval '1 minute' where id = $1`, [productAd.id]);
    expect((await ok<{ items: AdminAdRow[] }>("admin.ads", { state: "ended" }, owner)).items.map((a) => a.id)).toContain(productAd.id);
    expect(allProducts(await home(NEW_LAMKA)).some((p) => p.adId === productAd.id)).toBe(false);
    expectError(await rpc("admin.adSetStatus", { id: productAd.id, action: "pause" }, owner), "CONFLICT");

    // Scheduled for later.
    const later = await ok<AdminAdRow>(
      "admin.adSave",
      { ad: adIn({ kind: "featured_product", title: "Tea later", productId: tea.productId, startsAt: ahead(DAY), endsAt: ahead(2 * DAY) }) },
      owner,
    );
    expect(later).toMatchObject({ state: "scheduled", status: "scheduled" });
    expect(allProducts(await home(NEW_LAMKA)).some((p) => p.adId === later.id)).toBe(false);
    const counts = (await ok<{ counts: Record<string, number> }>("admin.ads", {}, owner)).counts;
    expect(counts.scheduled).toBeGreaterThanOrEqual(1);
    expect(counts.cancelled).toBeGreaterThanOrEqual(1);
    await ok("admin.adSetStatus", { id: later.id, action: "cancel" }, owner);
  });
});

// Pickers -----------------------------------------------------------------------------------------------------------

describe("pickers", () => {
  it("lookups list categories, active shops and banners; product search finds live products by title or shop", async () => {
    const l = await ok<{ categories: { path: string }[]; stores: { id: string }[]; banners: { id: string }[] }>("admin.marketingLookups", {}, catalog.token);
    expect(l.categories.map((c) => c.path)).toContain("grocery.spices");
    expect(l.stores.map((s) => s.id)).toContain(grocer.storeId);
    const found = await ok<{ id: string; storeName: string }[]>("admin.marketingProducts", { q: "king chilli" }, catalog.token);
    expect(found[0]).toMatchObject({ id: chilli.productId, storeName: grocer.name });
    const byIds = await ok<{ id: string }[]>("admin.marketingProducts", { ids: [tea.productId, chilli.productId] }, catalog.token);
    expect(byIds.map((p) => p.id)).toEqual([tea.productId, chilli.productId]);
    expect(await ok("admin.marketingProducts", { q: "%_" }, catalog.token)).toEqual([]);
  });
});
