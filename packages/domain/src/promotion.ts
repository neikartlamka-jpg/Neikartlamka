import type { Paise } from "@toumun/utils/money";

/**
 * A seller-funded offer on chosen products (phase1plan.md 8.2, Promotions).
 * Percent offers are in basis points (1000 = 10%); flat offers are paise off each unit.
 */
export interface Promotion {
  id: string;
  title: string;
  kind: "percent" | "flat";
  value: number;
  startsAt: Date;
  endsAt: Date;
  status: "pending_review" | "approved" | "rejected" | "ended";
  /** Percent offers only: the most taken off one unit (platform special offers). */
  maxDiscountPaise?: number | null;
  /**
   * Who pays: the shop (seller promotions, the default) or NEIKart (special offers, phase2plan.md 4.9). A
   * platform-funded offer lowers what the customer pays, never what the shop is paid.
   */
  fundedBy?: "seller" | "platform";
}

/** An offer never takes an item below ₹1. */
export const PROMOTION_FLOOR_PAISE = 100;

/** Live = approved by the admin and inside its dates. Pending, rejected, paused (ended) and expired offers never apply. */
export function isPromotionLive(p: Pick<Promotion, "status" | "startsAt" | "endsAt">, at: Date): boolean {
  return p.status === "approved" && p.startsAt <= at && at < p.endsAt;
}

/** Paise taken off one unit. Percent offers round down, so the seller never funds more than they agreed. */
export function promotionUnitDiscount(unitPrice: Paise, p: Pick<Promotion, "kind" | "value" | "maxDiscountPaise">): Paise {
  let raw = p.kind === "percent" ? Math.floor((unitPrice * p.value) / 10_000) : p.value;
  if (p.kind === "percent" && p.maxDiscountPaise != null) raw = Math.min(raw, p.maxDiscountPaise);
  return Math.max(0, Math.min(raw, unitPrice - PROMOTION_FLOOR_PAISE));
}

/** The live offer that saves the customer most on this unit price, or null. */
export function bestPromotion<P extends Promotion>(unitPrice: Paise, promotions: readonly P[], at: Date): { promotion: P; unitDiscount: Paise } | null {
  let best: { promotion: P; unitDiscount: Paise } | null = null;
  for (const p of promotions) {
    if (!isPromotionLive(p, at)) continue;
    const unitDiscount = promotionUnitDiscount(unitPrice, p);
    if (unitDiscount > 0 && (!best || unitDiscount > best.unitDiscount)) best = { promotion: p, unitDiscount };
  }
  return best;
}
