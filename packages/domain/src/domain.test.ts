import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  allocateDiscount,
  allowedTransitions,
  canTransition,
  codEligibility,
  commissionFor,
  DEFAULT_COD_SETTINGS,
  IllegalTransitionError,
  ORDER_STATUSES,
  priceCart,
  resolveCommissionRule,
  sellerPayable,
  transition,
  type CommissionRule,
  type Coupon,
} from "./index";

const at = new Date("2026-12-17T10:00:00Z");
const epoch = new Date("2026-01-01T00:00:00Z");

describe("order state machine", () => {
  it("lets the seller accept a confirmed order but not a customer", () => {
    expect(transition("confirmed", "accepted", "seller")).toBe("accepted");
    expect(() => transition("confirmed", "accepted", "customer")).toThrow(IllegalTransitionError);
  });
  it("lets customers cancel only before packing", () => {
    expect(canTransition("accepted", "cancelled", "customer")).toBe(true);
    expect(canTransition("packed", "cancelled", "customer")).toBe(false);
  });
  it("never allows leaving a terminal state (property)", () => {
    const terminal = ORDER_STATUSES.filter((s) => (["customer", "seller", "rider", "admin", "system"] as const).every((a) => allowedTransitions(s, a).length === 0));
    expect(terminal).toEqual(expect.arrayContaining(["cancelled", "refunded", "rejected"]));
  });
  it("only delivered orders can start a return", () => {
    for (const s of ORDER_STATUSES) {
      expect(canTransition(s, "return_requested", "customer")).toBe(s === "delivered");
    }
  });
});

describe("commission", () => {
  const rules: CommissionRule[] = [
    { id: "platform", scope: "platform", percentBps: 1000, fixedPaise: 0, priority: 0, validFrom: epoch },
    { id: "fashion", scope: "category", categoryPath: "fashion", percentBps: 1200, fixedPaise: 0, priority: 0, validFrom: epoch },
    { id: "shawls", scope: "category", categoryPath: "fashion.women.shawls", percentBps: 800, fixedPaise: 0, priority: 0, validFrom: epoch },
    { id: "seller-x", scope: "seller", sellerId: "x", percentBps: 500, fixedPaise: 1000, priority: 0, validFrom: epoch },
  ];
  it("picks the most specific rule", () => {
    expect(resolveCommissionRule(rules, { sellerId: "y", categoryPath: "grocery.rice", saleValue: 1, at })?.id).toBe("platform");
    expect(resolveCommissionRule(rules, { sellerId: "y", categoryPath: "fashion.men", saleValue: 1, at })?.id).toBe("fashion");
    expect(resolveCommissionRule(rules, { sellerId: "y", categoryPath: "fashion.women.shawls", saleValue: 1, at })?.id).toBe("shawls");
    expect(resolveCommissionRule(rules, { sellerId: "x", categoryPath: "fashion.women.shawls", saleValue: 1, at })?.id).toBe("seller-x");
  });
  it("does not match a sibling category by prefix", () => {
    expect(resolveCommissionRule(rules, { sellerId: "y", categoryPath: "fashionable", saleValue: 1, at })?.id).toBe("platform");
  });
  it("respects min, max and never exceeds the sale value", () => {
    const rule = { ...rules[0]!, minPaise: 500, maxPaise: 5_000 };
    expect(commissionFor(rule, 1_000)).toBe(500);
    expect(commissionFor(rule, 1_000_000)).toBe(5_000);
    expect(commissionFor({ ...rule, minPaise: 10_000, maxPaise: null }, 2_000)).toBe(2_000);
  });
});

describe("seller payable", () => {
  it("subtracts commission, GST on commission, TCS and TDS", () => {
    const r = sellerPayable({
      lines: [{ saleValue: 100_000, gstRateBps: 500, commission: 10_000 }],
      seller: { gstRegistered: true, hasPan: true, tdsExempt: false },
    });
    expect(r.gross).toBe(100_000);
    expect(r.gstOnCommission).toBe(1_800);
    expect(r.tcs).toBe(476); // 0.5% of 95,238 net taxable
    expect(r.tds).toBe(100);
    expect(r.payable).toBe(100_000 - 10_000 - 1_800 - 476 - 100);
  });
  it("payable never exceeds gross and is never negative (property)", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ saleValue: fc.integer({ min: 0, max: 10_000_000 }), gstRateBps: fc.constantFrom(0, 500, 1800, 4000), commission: fc.integer({ min: 0, max: 10_000_000 }) }), { minLength: 1, maxLength: 10 }),
        fc.boolean(),
        (lines, reg) => {
          const r = sellerPayable({ lines, seller: { gstRegistered: reg, hasPan: true, tdsExempt: false } });
          return r.payable >= 0 && r.payable <= r.gross;
        },
      ),
    );
  });
  it("the platform's own store keeps the whole sale: no commission, GST on it, TCS or TDS (property)", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ saleValue: fc.integer({ min: 0, max: 10_000_000 }), gstRateBps: fc.constantFrom(0, 500, 1800, 4000), commission: fc.integer({ min: 0, max: 10_000_000 }) }), { minLength: 1, maxLength: 10 }),
        fc.boolean(),
        fc.boolean(),
        (lines, reg, pan) => {
          const r = sellerPayable({ lines, seller: { gstRegistered: reg, hasPan: pan, tdsExempt: false, platformOwned: true } });
          return r.commission === 0 && r.gstOnCommission === 0 && r.tcs === 0 && r.tds === 0 && r.payable === r.gross;
        },
      ),
    );
  });
});

describe("discount allocation (property)", () => {
  it("always sums exactly to the discount and never exceeds a line", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 1, max: 5_000_000 }), { minLength: 1, maxLength: 12 }), fc.double({ min: 0, max: 1, noNaN: true }), (lines, frac) => {
        const total = lines.reduce((a, b) => a + b, 0);
        const discount = Math.floor(total * frac);
        const shares = allocateDiscount(lines, discount);
        return shares.reduce((a, b) => a + b, 0) === discount && shares.every((s, i) => s <= lines[i]!);
      }),
    );
  });
});

describe("cart pricing", () => {
  const lines = [
    { variantId: "a", storeId: "s1", categoryPath: "grocery.rice", qty: 2, unitPrice: 12_000, unitMrp: 14_000, gstRateBps: 500 },
    { variantId: "b", storeId: "s2", categoryPath: "fashion.women.shawls", qty: 1, unitPrice: 150_000, unitMrp: 180_000, gstRateBps: 500 },
  ];
  const stores = [
    { storeId: "s1", deliveryFee: 2_000, freeDeliveryAbove: 50_000, minOrder: 0 },
    { storeId: "s2", deliveryFee: 3_000, freeDeliveryAbove: 100_000, minOrder: 0 },
  ];
  it("splits by store and applies free-delivery thresholds", () => {
    const r = priceCart({ lines, stores, isFirstOrder: false, paymentMethod: "online", codFee: 0, at });
    expect(r.stores.map((s) => s.deliveryFee)).toEqual([2_000, 0]);
    expect(r.subtotal).toBe(174_000);
    expect(r.total).toBe(176_000);
    expect(r.savings).toBe(34_000);
  });
  it("applies a coupon only to eligible lines and adds the COD fee", () => {
    const coupon: Coupon = {
      code: "PUAN10", type: "percent", value: 1000, maxDiscountPaise: 10_000, minOrderPaise: 0, fundedBy: "platform",
      categoryPath: "fashion", firstOrderOnly: false, validFrom: epoch, isActive: true,
    };
    const r = priceCart({ lines, stores, coupon, isFirstOrder: false, paymentMethod: "cod", codFee: 1_000, at });
    expect(r.couponDiscount).toBe(10_000);
    expect(r.stores[0]!.discount).toBe(0);
    expect(r.stores[1]!.discount).toBe(10_000);
    expect(r.codFee).toBe(1_000);
    expect(r.total).toBe(174_000 - 10_000 + 2_000 + 1_000);
  });
  it("explains why a coupon does not apply", () => {
    const coupon: Coupon = {
      code: "BIG", type: "flat", value: 5_000, minOrderPaise: 500_000, fundedBy: "platform",
      firstOrderOnly: false, validFrom: epoch, isActive: true,
    };
    const r = priceCart({ lines, stores, coupon, isFirstOrder: false, paymentMethod: "online", codFee: 0, at });
    expect(r.couponDiscount).toBe(0);
    expect(r.couponMessage).toMatch(/Add items worth ₹3260 more/);
  });
});

describe("COD eligibility", () => {
  const base = { orderTotal: 100_000, accountCreatedAt: epoch, openCodOrders: 0, refusedDeliveries: 0, codBlocked: false, pincodeAllowsCod: true, now: at };
  it("allows a normal order", () => expect(codEligibility(DEFAULT_COD_SETTINGS, base).allowed).toBe(true));
  it("blocks above the limit", () => expect(codEligibility(DEFAULT_COD_SETTINGS, { ...base, orderTotal: 400_000 }).allowed).toBe(false));
  it("blocks after two refusals", () => expect(codEligibility(DEFAULT_COD_SETTINGS, { ...base, refusedDeliveries: 2 }).allowed).toBe(false));
  it("limits new accounts to one open COD order", () => {
    const fresh = { ...base, accountCreatedAt: new Date(at.getTime() - 86_400_000), openCodOrders: 1 };
    expect(codEligibility(DEFAULT_COD_SETTINGS, fresh).allowed).toBe(false);
  });
});

import { deliveryEstimate } from "./delivery";

describe("deliveryEstimate", () => {
  const at = (hhmm: string) => new Date(`2026-12-17T${hhmm}:00+05:30`);
  it("gives a minute range during rider hours", () => {
    const e = deliveryEstimate({ prepMinutes: 15, distanceM: 1200, now: at("11:00") });
    expect(e.kind).toBe("today");
    expect(e.short).toBe("30–40 min");
  });
  it("rolls to tomorrow when the delivery would end after 19:30", () => {
    expect(deliveryEstimate({ prepMinutes: 15, distanceM: 1200, now: at("19:05") }).short).toBe("Tomorrow, 8–9 am");
  });
  it("promises the morning before riders start", () => {
    expect(deliveryEstimate({ prepMinutes: 15, distanceM: 500, now: at("06:30") }).short).toBe("Today, 8–9 am");
  });
});
