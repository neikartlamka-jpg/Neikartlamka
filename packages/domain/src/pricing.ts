import { sum, type Paise } from "@toumun/utils/money";
import { allocateDiscount, evaluateCoupon, type Coupon } from "./coupon";
import { gstFromInclusive } from "./tax";

export interface PricingLine {
  variantId: string;
  storeId: string;
  categoryPath: string;
  qty: number;
  unitPrice: Paise;
  unitMrp: Paise;
  gstRateBps: number;
  /** Seller-funded offer taken off each unit before any coupon (see promotion.ts). */
  promoUnitDiscount?: Paise;
}

export interface StoreDelivery {
  storeId: string;
  deliveryFee: Paise;
  /** Delivery is free when this store's subtotal reaches the threshold. */
  freeDeliveryAbove?: Paise | null;
  minOrder: Paise;
}

export interface PricingInput {
  lines: readonly PricingLine[];
  stores: readonly StoreDelivery[];
  coupon?: Coupon | null;
  isFirstOrder: boolean;
  paymentMethod: "online" | "cod";
  codFee: Paise;
  at: Date;
}

export interface PricedLine extends PricingLine {
  /** Unit price after the seller's offer. */
  offerUnitPrice: Paise;
  /** Seller-funded offer on this line (list price × qty − lineTotal). */
  promoDiscount: Paise;
  /** After the offer, before any coupon. */
  lineTotal: Paise;
  lineMrpTotal: Paise;
  discount: Paise;
  saleValue: Paise;
  tax: Paise;
}

export interface PricedStore {
  storeId: string;
  lines: PricedLine[];
  subtotal: Paise;
  mrpTotal: Paise;
  /** Seller-funded offers in this store (already out of subtotal). */
  promoDiscount: Paise;
  /** Coupon share for this store. */
  discount: Paise;
  deliveryFee: Paise;
  tax: Paise;
  total: Paise;
  belowMinOrder: boolean;
}

export interface PricedCart {
  stores: PricedStore[];
  /** After seller offers, before the coupon. */
  subtotal: Paise;
  mrpTotal: Paise;
  /** Seller-funded offers across the cart (already out of subtotal). */
  promoDiscount: Paise;
  /** MRP savings (including offers) + coupon discount, shown as "You save". */
  savings: Paise;
  couponDiscount: Paise;
  couponMessage: string | null;
  couponFundedBy: "platform" | "seller" | null;
  deliveryFee: Paise;
  codFee: Paise;
  tax: Paise;
  total: Paise;
}

/**
 * Prices a cart entirely on the server. The client never sends prices.
 * All amounts are GST-inclusive paise; `tax` is the GST contained in them.
 */
export function priceCart(input: PricingInput): PricedCart {
  // Offer first; the coupon then works on what is left (phase1plan.md 8.2 Promotions).
  const offerUnits = input.lines.map((l) => l.unitPrice - Math.max(0, Math.min(l.promoUnitDiscount ?? 0, l.unitPrice)));
  const lineTotals = input.lines.map((l, i) => offerUnits[i]! * l.qty);

  let couponDiscount = 0;
  let freeDelivery = false;
  let couponMessage: string | null = null;
  const discounts = input.lines.map(() => 0);

  if (input.coupon) {
    const result = evaluateCoupon(input.coupon, {
      lines: input.lines.map((l, i) => ({ storeId: l.storeId, categoryPath: l.categoryPath, lineTotal: lineTotals[i]! })),
      isFirstOrder: input.isFirstOrder,
      at: input.at,
    });
    if (result.ok) {
      couponDiscount = result.itemDiscount;
      freeDelivery = result.freeDelivery;
      const shares = allocateDiscount(
        result.eligibleLineIndexes.map((i) => lineTotals[i]!),
        result.itemDiscount,
      );
      result.eligibleLineIndexes.forEach((lineIdx, k) => (discounts[lineIdx] = shares[k]!));
    } else {
      couponMessage = result.reason;
    }
  }

  const pricedLines: PricedLine[] = input.lines.map((l, i) => {
    const lineTotal = lineTotals[i]!;
    const discount = discounts[i]!;
    const saleValue = lineTotal - discount;
    return {
      ...l,
      offerUnitPrice: offerUnits[i]!,
      promoDiscount: l.unitPrice * l.qty - lineTotal,
      lineTotal,
      lineMrpTotal: l.unitMrp * l.qty,
      discount,
      saleValue,
      tax: gstFromInclusive(saleValue, l.gstRateBps),
    };
  });

  const storeIds = [...new Set(input.lines.map((l) => l.storeId))];
  const stores: PricedStore[] = storeIds.map((storeId) => {
    const lines = pricedLines.filter((l) => l.storeId === storeId);
    const config = input.stores.find((s) => s.storeId === storeId);
    const subtotal = sum(lines.map((l) => l.lineTotal));
    const discount = sum(lines.map((l) => l.discount));
    const free =
      freeDelivery || (config?.freeDeliveryAbove != null && subtotal >= config.freeDeliveryAbove);
    const deliveryFee = free ? 0 : (config?.deliveryFee ?? 0);
    const tax = sum(lines.map((l) => l.tax));
    return {
      storeId,
      lines,
      subtotal,
      mrpTotal: sum(lines.map((l) => l.lineMrpTotal)),
      promoDiscount: sum(lines.map((l) => l.promoDiscount)),
      discount,
      deliveryFee,
      tax,
      total: subtotal - discount + deliveryFee,
      belowMinOrder: subtotal < (config?.minOrder ?? 0),
    };
  });

  const subtotal = sum(stores.map((s) => s.subtotal));
  const mrpTotal = sum(stores.map((s) => s.mrpTotal));
  const deliveryFee = sum(stores.map((s) => s.deliveryFee));
  const codFee = input.paymentMethod === "cod" ? input.codFee : 0;

  return {
    stores,
    subtotal,
    mrpTotal,
    promoDiscount: sum(stores.map((s) => s.promoDiscount)),
    savings: mrpTotal - subtotal + couponDiscount,
    couponDiscount,
    couponMessage,
    couponFundedBy: input.coupon && couponDiscount + (freeDelivery ? 1 : 0) > 0 ? input.coupon.fundedBy : null,
    deliveryFee,
    codFee,
    tax: sum(stores.map((s) => s.tax)),
    total: subtotal - couponDiscount + deliveryFee + codFee,
  };
}
