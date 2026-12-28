import { applyBps, type Paise } from "@toumun/utils/money";

export type CouponType = "percent" | "flat" | "free_delivery";

export interface Coupon {
  code: string;
  type: CouponType;
  /** bps for percent coupons, paise for flat coupons, ignored for free delivery. */
  value: number;
  maxDiscountPaise?: number | null;
  minOrderPaise: number;
  fundedBy: "platform" | "seller";
  storeId?: string | null;
  categoryPath?: string | null;
  firstOrderOnly: boolean;
  validFrom: Date;
  validTo?: Date | null;
  isActive: boolean;
  usesLeft?: number | null;
  usesLeftForUser?: number | null;
  /** Uses left for the delivery phone number / this browser or app install (null = no such limit). */
  usesLeftForPhone?: number | null;
  usesLeftForDevice?: number | null;
  /** The code has a per-device limit but no browser or app install id came with the request, so it can't be checked. */
  deviceMissing?: boolean;
}

export interface CouponLine {
  storeId: string;
  categoryPath: string;
  lineTotal: Paise;
}

export type CouponResult =
  | { ok: true; itemDiscount: Paise; freeDelivery: boolean; eligibleLineIndexes: number[] }
  | { ok: false; reason: string };

export function evaluateCoupon(
  coupon: Coupon,
  ctx: { lines: readonly CouponLine[]; isFirstOrder: boolean; at: Date },
): CouponResult {
  if (!coupon.isActive || (coupon.validTo && ctx.at >= coupon.validTo)) {
    return { ok: false, reason: "This code has expired." };
  }
  // A code that starts later hasn't expired: say so, so nobody gives up on it.
  if (ctx.at < coupon.validFrom) return { ok: false, reason: "This code isn't active yet." };
  if (coupon.usesLeft != null && coupon.usesLeft <= 0) return { ok: false, reason: "This code has been fully used." };
  if (coupon.usesLeftForUser != null && coupon.usesLeftForUser <= 0) {
    return { ok: false, reason: "You've already used this code." };
  }
  if (coupon.usesLeftForPhone != null && coupon.usesLeftForPhone <= 0) {
    return { ok: false, reason: "This code has already been used with this phone number." };
  }
  if (coupon.deviceMissing) {
    return { ok: false, reason: "This code needs the NEIKart app or website to check it. Update the app and try again." };
  }
  if (coupon.usesLeftForDevice != null && coupon.usesLeftForDevice <= 0) {
    return { ok: false, reason: "This code has already been used on this device." };
  }
  if (coupon.firstOrderOnly && !ctx.isFirstOrder) return { ok: false, reason: "This code is for your first order only." };

  const eligibleLineIndexes = ctx.lines.flatMap((line, i) => {
    const storeOk = !coupon.storeId || line.storeId === coupon.storeId;
    const catOk =
      !coupon.categoryPath ||
      line.categoryPath === coupon.categoryPath ||
      line.categoryPath.startsWith(`${coupon.categoryPath}.`);
    return storeOk && catOk ? [i] : [];
  });
  if (eligibleLineIndexes.length === 0) return { ok: false, reason: "None of the items in your cart qualify." };

  const eligibleTotal = eligibleLineIndexes.reduce((t, i) => t + (ctx.lines[i]?.lineTotal ?? 0), 0);
  if (eligibleTotal < coupon.minOrderPaise) {
    return { ok: false, reason: `Add items worth ₹${Math.ceil((coupon.minOrderPaise - eligibleTotal) / 100)} more to use this code.` };
  }

  if (coupon.type === "free_delivery") return { ok: true, itemDiscount: 0, freeDelivery: true, eligibleLineIndexes };

  let discount = coupon.type === "percent" ? applyBps(eligibleTotal, coupon.value) : coupon.value;
  if (coupon.maxDiscountPaise != null) discount = Math.min(discount, coupon.maxDiscountPaise);
  discount = Math.min(discount, eligibleTotal);
  return { ok: true, itemDiscount: discount, freeDelivery: false, eligibleLineIndexes };
}

/** Split a discount across lines in proportion to their value; remainders go to the largest line. */
export function allocateDiscount(lineTotals: readonly Paise[], discount: Paise): Paise[] {
  const total = lineTotals.reduce((a, b) => a + b, 0);
  if (total === 0 || discount === 0) return lineTotals.map(() => 0);
  const shares = lineTotals.map((v) => Math.floor((v * discount) / total));
  let remainder = discount - shares.reduce((a, b) => a + b, 0);
  const order = lineTotals.map((v, i) => [v, i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0; remainder > 0; k = (k + 1) % order.length, remainder--) {
    const idx = order[k]![1];
    shares[idx] = shares[idx]! + 1;
  }
  return shares;
}
