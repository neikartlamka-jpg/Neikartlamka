import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  commissionFor,
  effectiveFeeBps,
  feePercentLabel,
  feeRateForLabel,
  GST_ON_SERVICES_BPS,
  PAYMENT_FEE_DEFAULT_BPS,
  PAYMENT_FEE_MAX_BPS,
  paymentFeeFor,
  paymentFeeLineLabel,
  paymentFeeRiseNeedsApproval,
  sellerPayable,
  type CommissionRule,
} from "./index";

const seller = { gstRegistered: true, hasPan: true, tdsExempt: false };

describe("payment fee (docs/adr/017-payment-fee.md)", () => {
  it("the shop pays 2% + 18% GST on an online order by default", () => {
    expect(PAYMENT_FEE_DEFAULT_BPS).toBe(200);
    // ₹1,000 online order → ₹20 fee + ₹3.60 GST (the example on Settings → Money).
    expect(paymentFeeFor({ base: 100_000, paymentMethod: "online", policy: "seller", bps: 200 })).toEqual({ fee: 2_000, gstOnFee: 360 });
  });

  it("cash on delivery, the own store and 'NEIKart absorbs' pay nothing", () => {
    expect(paymentFeeFor({ base: 100_000, paymentMethod: "cod", policy: "seller", bps: 200 })).toEqual({ fee: 0, gstOnFee: 0 });
    expect(paymentFeeFor({ base: 100_000, paymentMethod: "online", policy: "seller", bps: 200, platformOwned: true })).toEqual({ fee: 0, gstOnFee: 0 });
    expect(paymentFeeFor({ base: 100_000, paymentMethod: "online", policy: "platform", bps: 200 })).toEqual({ fee: 0, gstOnFee: 0 });
    expect(paymentFeeFor({ base: 100_000, paymentMethod: "online", policy: "seller", bps: 0 })).toEqual({ fee: 0, gstOnFee: 0 });
  });

  it("rounds to whole paise, half up, exactly like commission", () => {
    // 2% of ₹3.33 = 6.66 paise → 7; GST 18% of 7 = 1.26 → 1.
    expect(paymentFeeFor({ base: 333, paymentMethod: "online", policy: "seller", bps: 200 })).toEqual({ fee: 7, gstOnFee: 1 });
    // 1.75% of ₹1,234.56 = 2160.48 paise → 2160; GST = 388.8 → 389.
    expect(paymentFeeFor({ base: 123_456, paymentMethod: "online", policy: "seller", bps: 175 })).toEqual({ fee: 2_160, gstOnFee: 389 });
    const rule: CommissionRule = { id: "r", scope: "platform", percentBps: 175, fixedPaise: 0, priority: 0, validFrom: new Date(0) };
    expect(paymentFeeFor({ base: 123_456, paymentMethod: "online", policy: "seller", bps: 175 }).fee).toBe(commissionFor(rule, 123_456));
  });

  it("refuses a rate outside 0–5%", () => {
    expect(() => paymentFeeFor({ base: 100, paymentMethod: "online", policy: "seller", bps: PAYMENT_FEE_MAX_BPS + 1 })).toThrow(RangeError);
    expect(() => paymentFeeFor({ base: 100, paymentMethod: "online", policy: "seller", bps: -1 })).toThrow(RangeError);
    expect(() => paymentFeeFor({ base: 100, paymentMethod: "online", policy: "seller", bps: 1.5 })).toThrow(RangeError);
  });

  it("is taken from the payable next to commission, not on top of it", () => {
    const lines = [{ saleValue: 100_000, gstRateBps: 500, commission: 10_000 }];
    const without = sellerPayable({ lines, seller });
    const withFee = sellerPayable({ lines, seller, paymentFee: { policy: "seller", bps: 200, paymentMethod: "online" } });
    expect(withFee.commission).toBe(without.commission);
    expect(withFee.paymentFee).toBe(2_000); // 2% of the sale, not of sale − commission
    expect(withFee.gstOnPaymentFee).toBe(360);
    expect(withFee.payable).toBe(without.payable - 2_360);
    // COD and "NEIKart absorbs": identical to the old behaviour.
    expect(sellerPayable({ lines, seller, paymentFee: { policy: "seller", bps: 200, paymentMethod: "cod" } })).toEqual(without);
    expect(sellerPayable({ lines, seller, paymentFee: { policy: "platform", bps: 200, paymentMethod: "online" } })).toEqual(without);
    expect(without.paymentFee).toBe(0);
    expect(
      sellerPayable({ lines, seller: { ...seller, platformOwned: true }, paymentFee: { policy: "seller", bps: 200, paymentMethod: "online" } }).payable,
    ).toBe(100_000);
  });

  it("every paisa of the sale is accounted for: payable + commission + GST + fee + GST on fee + TCS + TDS = sale (property)", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            saleValue: fc.integer({ min: 0, max: 5_000_000 }),
            gstRateBps: fc.constantFrom(0, 500, 1800, 4000),
            pct: fc.integer({ min: 0, max: 3_000 }),
          }),
          { minLength: 1, maxLength: 8 },
        ),
        fc.integer({ min: 0, max: PAYMENT_FEE_MAX_BPS }),
        fc.constantFrom("online" as const, "cod" as const),
        fc.constantFrom("seller" as const, "platform" as const),
        fc.boolean(),
        fc.boolean(),
        (raw, bps, paymentMethod, policy, reg, pan) => {
          const lines = raw.map((l) => ({ saleValue: l.saleValue, gstRateBps: l.gstRateBps, commission: Math.round((l.saleValue * l.pct) / 10_000) }));
          const r = sellerPayable({ lines, seller: { gstRegistered: reg, hasPan: pan, tdsExempt: false }, paymentFee: { policy, bps, paymentMethod } });
          const expectedFee = paymentMethod === "online" && policy === "seller" ? Math.round((r.gross * bps) / 10_000) : 0;
          return (
            r.paymentFee === expectedFee &&
            r.gstOnPaymentFee === Math.round((expectedFee * GST_ON_SERVICES_BPS) / 10_000) &&
            r.payable >= 0 &&
            r.payable + r.commission + r.gstOnCommission + r.paymentFee + r.gstOnPaymentFee + r.tcs + r.tds === r.gross
          );
        },
      ),
    );
  });

  it("any rise, and any switch to the shop paying, needs approval; lowering never does", () => {
    expect(effectiveFeeBps({ policy: "platform", bps: 300 })).toBe(0);
    expect(paymentFeeRiseNeedsApproval({ policy: "seller", bps: 200 }, { policy: "seller", bps: 201 })).toBe(true);
    expect(paymentFeeRiseNeedsApproval({ policy: "seller", bps: 200 }, { policy: "seller", bps: 300 })).toBe(true);
    expect(paymentFeeRiseNeedsApproval({ policy: "seller", bps: 200 }, { policy: "seller", bps: 301 })).toBe(true);
    expect(paymentFeeRiseNeedsApproval({ policy: "seller", bps: 200 }, { policy: "seller", bps: 200 })).toBe(false);
    expect(paymentFeeRiseNeedsApproval({ policy: "seller", bps: 200 }, { policy: "seller", bps: 150 })).toBe(false);
    expect(paymentFeeRiseNeedsApproval({ policy: "platform", bps: 200 }, { policy: "seller", bps: 200 })).toBe(true);
    expect(paymentFeeRiseNeedsApproval({ policy: "platform", bps: 200 }, { policy: "seller", bps: 100 })).toBe(true);
    expect(paymentFeeRiseNeedsApproval({ policy: "platform", bps: 200 }, { policy: "seller", bps: 0 })).toBe(true);
    expect(paymentFeeRiseNeedsApproval({ policy: "seller", bps: 500 }, { policy: "platform", bps: 500 })).toBe(false);
    // The kept rate behind "NEIKart absorbs" can change freely: shops pay nothing either way.
    expect(paymentFeeRiseNeedsApproval({ policy: "platform", bps: 100 }, { policy: "platform", bps: 500 })).toBe(false);
  });

  it("labels the rate as people read it", () => {
    expect(feePercentLabel(200)).toBe("2%");
    expect(feePercentLabel(250)).toBe("2.5%");
    expect(feePercentLabel(175)).toBe("1.75%");
  });
});

describe("payment fee label", () => {
  it("prints the one rate a period's orders share, the current rate when none had a fee, none when it changed", () => {
    expect(feeRateForLabel([200, 0, 200], 250)).toBe(200);
    expect(feeRateForLabel([0, 0], 250)).toBe(250);
    expect(feeRateForLabel([200, 300], 250)).toBeNull();
    expect(paymentFeeLineLabel(200)).toBe("Payment fee (2% of online orders) + GST");
    expect(paymentFeeLineLabel(null)).toBe("Payment fee on online orders + GST");
  });
});
