import { describe, expect, it } from "vitest";
import {
  allocateDiscount,
  allowedTransitions,
  bestPromotion,
  canRequestReturn,
  codEligibility,
  commissionFor,
  CUSTOMER_STATUS_LABEL,
  customerCanCancel,
  customerCanRequestCancel,
  DEFAULT_COD_SETTINGS,
  deliveryEstimate,
  evaluateCoupon,
  expressEligible,
  gstFromInclusive,
  isPromotionLive,
  isTerminal,
  istMinutesOfDay,
  ORDER_STATUSES,
  priceCart,
  promotionUnitDiscount,
  resolveCommissionRule,
  returnDeadline,
  returnEligibility,
  SECOND_HAND_RETURN_DAYS,
  SECOND_HAND_RETURN_RULE,
  SECOND_HAND_RETURN_SHORT,
  returnReasonLabel,
  sellerPayable,
  STATUS_LABEL,
  statusTone,
  tcsOn,
  tdsOn,
  timelineStep,
  transition,
  type CodContext,
  type CommissionRule,
  type Coupon,
  type Promotion,
} from "./index";

/** IST is UTC+5:30, so 04:30Z = 10:00 IST. */
const ist = (hhmm: string) => new Date(`2026-12-17T${hhmm}:00+05:30`);
const at = ist("10:00");
const DAY = 86_400_000;

describe("order state machine", () => {
  it("every status has labels, a tone and a timeline step", () => {
    for (const s of ORDER_STATUSES) {
      expect(CUSTOMER_STATUS_LABEL[s]).toBeTruthy();
      expect(STATUS_LABEL[s]).toBeTruthy();
      expect(statusTone(s)).toMatch(/neutral|navy|success|warning|danger|info/);
      expect(timelineStep(s)).toBeTruthy();
    }
  });

  it("maps statuses onto the customer timeline", () => {
    expect(timelineStep("payment_pending")).toBe("placed");
    expect(timelineStep("confirmed")).toBe("placed");
    expect(timelineStep("accepted")).toBe("accepted");
    expect(timelineStep("packed")).toBe("packed");
    expect(timelineStep("ready_for_pickup")).toBe("packed");
    expect(timelineStep("out_for_delivery")).toBe("on_the_way");
    expect(timelineStep("delivery_failed")).toBe("on_the_way");
    expect(timelineStep("delivered")).toBe("delivered");
    expect(timelineStep("refunded")).toBe("delivered");
  });

  it("gives each kind of status its tone", () => {
    expect(statusTone("delivered")).toBe("success");
    expect(statusTone("refunded")).toBe("success");
    expect(statusTone("confirmed")).toBe("info");
    expect(statusTone("return_requested")).toBe("info");
    expect(statusTone("delivery_failed")).toBe("warning");
    expect(statusTone("payment_pending")).toBe("warning");
    expect(statusTone("rto_initiated")).toBe("warning");
    expect(statusTone("rejected")).toBe("danger");
    expect(statusTone("cancelled")).toBe("danger");
    expect(statusTone("return_rejected")).toBe("danger");
    expect(statusTone("out_for_delivery")).toBe("navy");
    expect(statusTone("packed")).toBe("neutral");
  });

  it("knows terminal states and cancel rules", () => {
    expect(isTerminal("cancelled")).toBe(true);
    expect(isTerminal("return_rejected")).toBe(true);
    expect(isTerminal("accepted")).toBe(false);
    expect(customerCanCancel("confirmed")).toBe(true);
    expect(customerCanCancel("packed")).toBe(false);
    expect(customerCanRequestCancel("packed")).toBe(true);
    expect(customerCanRequestCancel("ready_for_pickup")).toBe(true);
    expect(customerCanRequestCancel("accepted")).toBe(false);
  });

  it("lets only an admin overrule a rejected return", () => {
    expect(allowedTransitions("return_rejected", "admin")).toEqual(["return_approved"]);
    expect(allowedTransitions("return_rejected", "seller")).toEqual([]);
    expect(transition("return_received", "refunded", "system")).toBe("refunded");
    expect(() => transition("refunded", "cancelled", "admin")).toThrow(/cannot move/);
  });
});

describe("promotions", () => {
  const promo = (over: Partial<Promotion> = {}): Promotion => ({
    id: "p1",
    title: "10% off",
    kind: "percent",
    value: 1000,
    startsAt: new Date(at.getTime() - DAY),
    endsAt: new Date(at.getTime() + DAY),
    status: "approved",
    ...over,
  });

  it("is live only when approved and inside its dates", () => {
    expect(isPromotionLive(promo(), at)).toBe(true);
    expect(isPromotionLive(promo({ status: "pending_review" }), at)).toBe(false);
    expect(isPromotionLive(promo({ startsAt: new Date(at.getTime() + 1) }), at)).toBe(false);
    expect(isPromotionLive(promo({ endsAt: at }), at)).toBe(false);
  });

  it("rounds percent offers down and never goes below ₹1", () => {
    expect(promotionUnitDiscount(999, { kind: "percent", value: 1000 })).toBe(99);
    expect(promotionUnitDiscount(10_000, { kind: "flat", value: 2_500 })).toBe(2_500);
    expect(promotionUnitDiscount(150, { kind: "flat", value: 500 })).toBe(50);
    expect(promotionUnitDiscount(80, { kind: "flat", value: 50 })).toBe(0);
  });

  it("picks the live offer that saves the most", () => {
    const a = promo({ id: "a", value: 1000 });
    const b = promo({ id: "b", kind: "flat", value: 3000 });
    const off = promo({ id: "c", value: 5000, status: "rejected" });
    expect(bestPromotion(20_000, [a, b, off], at)).toEqual({ promotion: b, unitDiscount: 3000 });
    expect(bestPromotion(50_000, [a, b], at)?.promotion.id).toBe("a");
    expect(bestPromotion(20_000, [off], at)).toBeNull();
    expect(bestPromotion(100, [a], at)).toBeNull();
  });
});

describe("returns", () => {
  const delivered = new Date("2026-12-10T10:00:00Z");

  it("computes deadlines and the plain window check", () => {
    expect(returnDeadline(delivered, 0)).toBeNull();
    expect(returnDeadline(delivered, 7)?.getTime()).toBe(delivered.getTime() + 7 * DAY);
    expect(canRequestReturn(null, 7, at)).toBe(false);
    expect(canRequestReturn(delivered, 0, at)).toBe(false);
    expect(canRequestReturn(delivered, 7, new Date(delivered.getTime() + 2 * DAY))).toBe(true);
    expect(canRequestReturn(delivered, 7, new Date(delivered.getTime() + 8 * DAY))).toBe(false);
  });

  it("labels reasons, falling back to the code", () => {
    expect(returnReasonLabel("damaged")).toBe("Arrived damaged");
    expect(returnReasonLabel("other")).toBe("other");
  });

  it("closes returns for undelivered or non-returnable orders", () => {
    const closed = returnEligibility({ deliveredAt: null, returnBy: null, secondHand: false, now: at });
    expect(closed).toMatchObject({ open: false, deadline: null, reasons: [] });
    const noWindow = returnEligibility({ deliveredAt: delivered, returnBy: null, secondHand: false, now: at });
    expect(noWindow.open).toBe(false);
    const zero = returnEligibility({ deliveredAt: delivered, returnBy: delivered, secondHand: false, now: at });
    expect(zero.open).toBe(false);
  });

  it("allows every reason within a new item's window", () => {
    const returnBy = new Date(delivered.getTime() + 7 * DAY);
    const r = returnEligibility({ deliveredAt: delivered, returnBy, secondHand: false, now: new Date(delivered.getTime() + DAY) });
    expect(r.open).toBe(true);
    expect(r.deadline).toEqual(returnBy);
    expect(r.reasons.length).toBeGreaterThan(1);
    expect(r.photosRequired).toBe(false);
    const late = returnEligibility({ deliveredAt: delivered, returnBy, secondHand: false, now: new Date(delivered.getTime() + 8 * DAY) });
    expect(late.open).toBe(false);
  });

  it("narrows second-hand items to 2 days, not-as-described, with photos", () => {
    const returnBy = new Date(delivered.getTime() + 7 * DAY);
    const r = returnEligibility({ deliveredAt: delivered, returnBy, secondHand: true, now: new Date(delivered.getTime() + DAY) });
    expect(r.deadline?.getTime()).toBe(delivered.getTime() + 2 * DAY);
    expect(r.reasons).toEqual(["not_as_described"]);
    expect(r.photosRequired).toBe(true);
    // A shorter item window still wins.
    const shorter = new Date(delivered.getTime() + DAY);
    expect(returnEligibility({ deliveredAt: delivered, returnBy: shorter, secondHand: true, now: at }).deadline).toEqual(shorter);
    // No item window at all: the 2-day second-hand rule still applies.
    expect(returnEligibility({ deliveredAt: delivered, returnBy: null, secondHand: true, now: at }).deadline?.getTime()).toBe(
      delivered.getTime() + 2 * DAY,
    );
  });

  it("prints the second-hand rule from the same constant the deadline uses", () => {
    const days = `${SECOND_HAND_RETURN_DAYS} days`;
    expect(SECOND_HAND_RETURN_RULE).toBe(`Returns only if it is not as described, within ${days} of delivery, with photos.`);
    expect(SECOND_HAND_RETURN_SHORT).toBe(`${days}, only if not as described`);
    const r = returnEligibility({ deliveredAt: delivered, returnBy: null, secondHand: true, now: at });
    expect(r.rule).toBe(`Second-hand item: returns only if it is not as described, within ${days} of delivery, with photos.`);
  });
});

describe("delivery estimates", () => {
  it("reads the IST clock", () => {
    expect(istMinutesOfDay(ist("10:00"))).toBe(600);
    expect(istMinutesOfDay(ist("00:05"))).toBe(5);
  });

  it("promises minutes during rider hours", () => {
    const e = deliveryEstimate({ prepMinutes: 10, distanceM: 2000, now: ist("10:00") });
    expect(e.kind).toBe("today");
    expect(e.minMinutes).toBe(30);
    expect(e.maxMinutes).toBe(40);
    expect(e.short).toBe("30–40 min");
    // Unknown distance assumes 3 km.
    expect(deliveryEstimate({ prepMinutes: 10, distanceM: null, now: ist("10:00") }).minMinutes).toBe(30);
  });

  it("promises the first delivery hour before riders start and tomorrow's first hour after they stop", () => {
    expect(deliveryEstimate({ prepMinutes: 10, distanceM: 1000, now: ist("06:00") }).short).toBe("Today, 8–9 am");
    expect(deliveryEstimate({ prepMinutes: 10, distanceM: 1000, now: ist("19:20") }).kind).toBe("tomorrow");
  });

  it("only offers 1-hour delivery when everything lines up", () => {
    const ok = { localityIsExpress: true, storeOpen: true, prepMinutes: 15, ridersOnDuty: 1, now: ist("10:00") };
    expect(expressEligible(ok)).toBe(true);
    expect(expressEligible({ ...ok, localityIsExpress: false })).toBe(false);
    expect(expressEligible({ ...ok, storeOpen: false })).toBe(false);
    expect(expressEligible({ ...ok, prepMinutes: 25 })).toBe(false);
    expect(expressEligible({ ...ok, ridersOnDuty: 0 })).toBe(false);
    expect(expressEligible({ ...ok, now: ist("07:30") })).toBe(false);
    expect(expressEligible({ ...ok, now: ist("19:00") })).toBe(false);
    expect(typeof expressEligible({ ...ok, now: undefined })).toBe("boolean");
  });
});

describe("tax", () => {
  it("extracts GST, TCS and TDS", () => {
    expect(gstFromInclusive(10_500, 500)).toBe(500);
    expect(gstFromInclusive(10_000, 0)).toBe(0);
    expect(tcsOn(100_000, true)).toBe(500);
    expect(tcsOn(100_000, false)).toBe(0);
    expect(tdsOn(100_000, { hasPan: true, exempt: false })).toBe(100);
    expect(tdsOn(100_000, { hasPan: false, exempt: false })).toBe(5_000);
    expect(tdsOn(100_000, { hasPan: true, exempt: true })).toBe(0);
  });

  it("never pays a seller less than zero", () => {
    const p = sellerPayable({
      lines: [{ saleValue: 100, gstRateBps: 0, commission: 100 }],
      seller: { gstRegistered: false, hasPan: false, tdsExempt: false },
    });
    expect(p.payable).toBe(0);
  });
});

describe("cash on delivery", () => {
  const ctx = (over: Partial<CodContext> = {}): CodContext => ({
    orderTotal: 50_000,
    accountCreatedAt: new Date(at.getTime() - 100 * DAY),
    openCodOrders: 0,
    refusedDeliveries: 0,
    codBlocked: false,
    pincodeAllowsCod: true,
    now: at,
    ...over,
  });
  const s = DEFAULT_COD_SETTINGS;

  it("explains every refusal", () => {
    expect(codEligibility({ ...s, enabled: false }, ctx())).toMatchObject({ allowed: false, reason: /paused/ });
    expect(codEligibility(s, ctx({ pincodeAllowsCod: false }))).toMatchObject({ allowed: false, reason: /address/ });
    expect(codEligibility(s, ctx({ codBlocked: true }))).toMatchObject({ allowed: false, reason: /off for this account/ });
    expect(codEligibility(s, ctx({ refusedDeliveries: 2 }))).toMatchObject({ allowed: false });
    expect(codEligibility(s, ctx({ orderTotal: 400_000 }))).toMatchObject({ allowed: false, reason: /up to ₹3000/ });
    expect(
      codEligibility(s, ctx({ accountCreatedAt: new Date(at.getTime() - DAY), openCodOrders: 1 })),
    ).toMatchObject({ allowed: false, reason: /on the way/ });
  });

  it("allows new accounts their first cash order and old accounts several", () => {
    expect(codEligibility(s, ctx({ accountCreatedAt: new Date(at.getTime() - DAY) }))).toEqual({ allowed: true });
    expect(codEligibility(s, ctx({ openCodOrders: 3 }))).toEqual({ allowed: true });
  });
});

describe("commission", () => {
  const rule = (over: Partial<CommissionRule>): CommissionRule => ({
    id: "r",
    scope: "platform",
    percentBps: 500,
    fixedPaise: 0,
    priority: 0,
    validFrom: new Date(at.getTime() - DAY),
    ...over,
  });
  const input = { sellerId: "s1", categoryPath: "fashion.women", saleValue: 100_000, at };

  it("prefers seller+category over seller over category over platform", () => {
    const rules = [
      rule({ id: "platform" }),
      rule({ id: "cat", scope: "category", categoryPath: "fashion" }),
      rule({ id: "seller", scope: "seller", sellerId: "s1" }),
      rule({ id: "both", scope: "seller_category", sellerId: "s1", categoryPath: "fashion.women" }),
    ];
    expect(resolveCommissionRule(rules, input)?.id).toBe("both");
    expect(resolveCommissionRule(rules.slice(0, 3), input)?.id).toBe("seller");
    expect(resolveCommissionRule(rules.slice(0, 2), input)?.id).toBe("cat");
    expect(resolveCommissionRule(rules.slice(0, 1), input)?.id).toBe("platform");
  });

  it("ignores rules out of date, for other sellers or other categories, and incomplete rules", () => {
    const rules = [
      rule({ id: "future", validFrom: new Date(at.getTime() + DAY) }),
      rule({ id: "expired", validTo: at }),
      rule({ id: "other-seller", scope: "seller", sellerId: "s2" }),
      rule({ id: "other-cat", scope: "category", categoryPath: "grocery" }),
      rule({ id: "cat-no-path", scope: "category" }),
      rule({ id: "seller-no-id", scope: "seller" }),
      rule({ id: "both-no-cat", scope: "seller_category", sellerId: "s1" }),
    ];
    expect(resolveCommissionRule(rules, input)).toBeNull();
    expect(resolveCommissionRule([rule({ id: "open", validTo: new Date(at.getTime() + DAY) })], input)?.id).toBe("open");
  });

  it("a running promotion beats every standing rule, and only while it runs", () => {
    const end = new Date(at.getTime() + DAY);
    const rules = [
      rule({ id: "platform" }),
      rule({ id: "both", scope: "seller_category", sellerId: "s1", categoryPath: "fashion.women" }),
      rule({ id: "promo", scope: "promotion", categoryPath: "fashion", validTo: end, percentBps: 100 }),
    ];
    expect(resolveCommissionRule(rules, input)?.id).toBe("promo");
    // Before it starts and from its end on, the standing rules apply again.
    expect(resolveCommissionRule(rules, { ...input, at: end })?.id).toBe("both");
    const later = [...rules.slice(0, 2), rule({ id: "promo", scope: "promotion", validFrom: new Date(at.getTime() + 1), validTo: end })];
    expect(resolveCommissionRule(later, input)?.id).toBe("both");
    // Outside its category or for another seller it doesn't apply.
    expect(resolveCommissionRule(rules, { ...input, categoryPath: "grocery" })?.id).toBe("platform");
    expect(resolveCommissionRule([rule({ id: "p", scope: "promotion", sellerId: "s2", validTo: end })], input)).toBeNull();
    // Without an end it never applies (the database refuses it too).
    expect(resolveCommissionRule([rule({ id: "p", scope: "promotion" })], input)).toBeNull();
    // A seller's promotion beats a general one; a deeper category beats a wider one.
    const two = [
      rule({ id: "general", scope: "promotion", validTo: end }),
      rule({ id: "mine", scope: "promotion", sellerId: "s1", validTo: end }),
    ];
    expect(resolveCommissionRule(two, input)?.id).toBe("mine");
    const deep = [
      rule({ id: "wide", scope: "promotion", categoryPath: "fashion", validTo: end }),
      rule({ id: "deep", scope: "promotion", categoryPath: "fashion.women", validTo: end }),
    ];
    expect(resolveCommissionRule(deep, input)?.id).toBe("deep");
  });

  it("breaks ties by priority", () => {
    const rules = [rule({ id: "low", priority: 1 }), rule({ id: "high", priority: 5 })];
    expect(resolveCommissionRule(rules, input)?.id).toBe("high");
  });

  it("applies min, max and never exceeds the sale", () => {
    expect(commissionFor(null, 1000)).toBe(0);
    expect(commissionFor(rule({ minPaise: 2_000 }), 10_000)).toBe(2_000);
    expect(commissionFor(rule({ maxPaise: 100 }), 10_000)).toBe(100);
    expect(commissionFor(rule({ fixedPaise: 5_000 }), 1_000)).toBe(1_000);
  });
});

describe("coupons", () => {
  const coupon = (over: Partial<Coupon> = {}): Coupon => ({
    code: "SAVE",
    type: "percent",
    value: 1000,
    minOrderPaise: 0,
    fundedBy: "platform",
    firstOrderOnly: false,
    validFrom: new Date(at.getTime() - DAY),
    isActive: true,
    ...over,
  });
  const lines = [
    { storeId: "a", categoryPath: "fashion.women", lineTotal: 60_000 },
    { storeId: "b", categoryPath: "grocery", lineTotal: 40_000 },
  ];
  const ctx = { lines, isFirstOrder: false, at };

  it("refuses expired, used-up and first-order-only codes", () => {
    expect(evaluateCoupon(coupon({ isActive: false }), ctx)).toMatchObject({ ok: false, reason: /expired/ });
    expect(evaluateCoupon(coupon({ validFrom: new Date(at.getTime() + 1) }), ctx)).toMatchObject({ ok: false });
    expect(evaluateCoupon(coupon({ validTo: at }), ctx)).toMatchObject({ ok: false, reason: /expired/ });
    expect(evaluateCoupon(coupon({ usesLeft: 0 }), ctx)).toMatchObject({ ok: false, reason: /fully used/ });
    expect(evaluateCoupon(coupon({ usesLeftForUser: 0 }), ctx)).toMatchObject({ ok: false, reason: /already used/ });
    expect(evaluateCoupon(coupon({ firstOrderOnly: true }), ctx)).toMatchObject({ ok: false, reason: /first order/ });
    expect(evaluateCoupon(coupon({ firstOrderOnly: true }), { ...ctx, isFirstOrder: true }).ok).toBe(true);
  });

  it("refuses a per-device code it can't check, and one used up on this phone or device", () => {
    expect(evaluateCoupon(coupon({ deviceMissing: true }), ctx)).toMatchObject({ ok: false, reason: /NEIKart app or website/ });
    expect(evaluateCoupon(coupon({ usesLeftForPhone: 0 }), ctx)).toMatchObject({ ok: false, reason: /phone number/ });
    expect(evaluateCoupon(coupon({ usesLeftForDevice: 0 }), ctx)).toMatchObject({ ok: false, reason: /this device/ });
    expect(evaluateCoupon(coupon({ deviceMissing: false, usesLeftForDevice: 1, usesLeftForPhone: 1 }), ctx).ok).toBe(true);
  });

  it("limits codes to a store or category", () => {
    expect(evaluateCoupon(coupon({ storeId: "b" }), ctx)).toMatchObject({ ok: true, eligibleLineIndexes: [1], itemDiscount: 4_000 });
    expect(evaluateCoupon(coupon({ categoryPath: "fashion" }), ctx)).toMatchObject({ ok: true, eligibleLineIndexes: [0] });
    expect(evaluateCoupon(coupon({ categoryPath: "grocery" }), ctx)).toMatchObject({ eligibleLineIndexes: [1] });
    expect(evaluateCoupon(coupon({ storeId: "z" }), ctx)).toMatchObject({ ok: false, reason: /qualify/ });
  });

  it("asks for more when under the minimum", () => {
    expect(evaluateCoupon(coupon({ minOrderPaise: 150_000 }), ctx)).toMatchObject({ ok: false, reason: /₹500 more/ });
  });

  it("works out flat, capped and free-delivery discounts", () => {
    expect(evaluateCoupon(coupon({ type: "free_delivery" }), ctx)).toMatchObject({ ok: true, itemDiscount: 0, freeDelivery: true });
    expect(evaluateCoupon(coupon({ type: "flat", value: 5_000 }), ctx)).toMatchObject({ itemDiscount: 5_000 });
    expect(evaluateCoupon(coupon({ maxDiscountPaise: 2_000 }), ctx)).toMatchObject({ itemDiscount: 2_000 });
    expect(evaluateCoupon(coupon({ type: "flat", value: 500_000 }), ctx)).toMatchObject({ itemDiscount: 100_000 });
    expect(evaluateCoupon(coupon({ usesLeft: 3, usesLeftForUser: 1, validTo: new Date(at.getTime() + DAY) }), ctx).ok).toBe(true);
  });

  it("splits discounts by value and handles nothing to split", () => {
    expect(allocateDiscount([0, 0], 100)).toEqual([0, 0]);
    expect(allocateDiscount([100, 200], 0)).toEqual([0, 0]);
    expect(allocateDiscount([1, 1, 1], 2).reduce((a, b) => a + b, 0)).toBe(2);
  });
});

describe("cart pricing", () => {
  const line = (over = {}) => ({
    variantId: "v1",
    storeId: "a",
    categoryPath: "fashion",
    qty: 2,
    unitPrice: 10_000,
    unitMrp: 12_000,
    gstRateBps: 500,
    ...over,
  });
  const base = { stores: [{ storeId: "a", deliveryFee: 3_000, freeDeliveryAbove: 50_000, minOrder: 30_000 }], isFirstOrder: false, codFee: 2_000, at };

  it("applies seller offers, delivery, the minimum order and the COD fee", () => {
    const cart = priceCart({ ...base, lines: [line({ promoUnitDiscount: 1_000 })], paymentMethod: "cod" });
    expect(cart.subtotal).toBe(18_000);
    expect(cart.promoDiscount).toBe(2_000);
    expect(cart.deliveryFee).toBe(3_000);
    expect(cart.codFee).toBe(2_000);
    expect(cart.stores[0]!.belowMinOrder).toBe(true);
    expect(cart.total).toBe(23_000);
    expect(cart.couponFundedBy).toBeNull();
  });

  it("makes delivery free above the threshold and skips the COD fee online", () => {
    const cart = priceCart({ ...base, lines: [line({ qty: 6 })], paymentMethod: "online" });
    expect(cart.deliveryFee).toBe(0);
    expect(cart.codFee).toBe(0);
    expect(cart.stores[0]!.belowMinOrder).toBe(false);
  });

  it("treats a store without settings as free delivery and no minimum, and caps offers at the price", () => {
    const cart = priceCart({ ...base, stores: [], lines: [line({ promoUnitDiscount: 50_000 })], paymentMethod: "online" });
    expect(cart.subtotal).toBe(0);
    expect(cart.deliveryFee).toBe(0);
    expect(cart.stores[0]!.belowMinOrder).toBe(false);
  });

  it("reports a refused coupon and credits a free-delivery coupon's funder", () => {
    const expired: Coupon = {
      code: "OLD",
      type: "percent",
      value: 1000,
      minOrderPaise: 0,
      fundedBy: "seller",
      firstOrderOnly: false,
      validFrom: new Date(at.getTime() - 2 * DAY),
      validTo: new Date(at.getTime() - DAY),
      isActive: true,
    };
    const refused = priceCart({ ...base, coupon: expired, lines: [line()], paymentMethod: "online" });
    expect(refused.couponMessage).toMatch(/expired/);
    expect(refused.couponFundedBy).toBeNull();
    const free = priceCart({
      ...base,
      coupon: { ...expired, type: "free_delivery", validTo: null },
      lines: [line()],
      paymentMethod: "online",
    });
    expect(free.deliveryFee).toBe(0);
    expect(free.couponFundedBy).toBe("seller");
    const pct = priceCart({ ...base, coupon: { ...expired, validTo: null }, lines: [line()], paymentMethod: "online" });
    expect(pct.couponDiscount).toBe(2_000);
    expect(pct.savings).toBe(4_000 + 2_000);
  });
});
