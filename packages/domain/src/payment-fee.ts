import { applyBps, type Paise } from "@toumun/utils/money";
import { GST_ON_SERVICES_BPS } from "./tax";

/**
 * Payment fee (decided 25 Dec 2026, docs/adr/017-payment-fee.md; plan.md §13 q2).
 *
 * The shop pays a fixed payment fee on seller orders the customer paid online, like Swiggy/Zomato's "payment
 * mechanism fee" or Flipkart's "collection fee". It is a rate the owner sets (basis points, not the real Cashfree
 * charge, so shops can predict it), plus GST at the same 18% as GST on commission. Cash on delivery and the
 * platform's own store pay none. "platform" means NEIKart absorbs the fee and the shop pays nothing.
 *
 * Fee and commission are each worked out on the same base (the seller order's sale value, commission's base), never
 * one on top of the other, and rounded the same way (applyBps: integer paise, half up).
 */
export const PAYMENT_FEE_POLICIES = ["platform", "seller"] as const;
export type PaymentFeePolicy = (typeof PAYMENT_FEE_POLICIES)[number];

/** 2.00%: the default rate from 25 Dec 2026. */
export const PAYMENT_FEE_DEFAULT_BPS = 200;
/** The highest rate the owner can set (5.00%). */
export const PAYMENT_FEE_MAX_BPS = 500;

export interface PaymentFeeSnapshot {
  /** Who pays, as stored on the seller order at checkout. */
  policy: PaymentFeePolicy;
  /** The rate stored on the seller order at checkout. */
  bps: number;
}

export interface PaymentFeeInput extends PaymentFeeSnapshot {
  /** The commission base: the seller order's sale value (sum of line sale values). */
  base: Paise;
  paymentMethod: "online" | "cod";
  platformOwned?: boolean;
}

export interface PaymentFee {
  fee: Paise;
  gstOnFee: Paise;
}

/** The rate a shop actually pays: 0 when NEIKart absorbs it. */
export const effectiveFeeBps = (s: PaymentFeeSnapshot): number => (s.policy === "seller" ? s.bps : 0);

/** What the shop pays for taking an online payment on one seller order. */
export function paymentFeeFor(input: PaymentFeeInput): PaymentFee {
  if (input.paymentMethod !== "online" || input.platformOwned || input.policy !== "seller") return { fee: 0, gstOnFee: 0 };
  if (!Number.isInteger(input.bps) || input.bps < 0 || input.bps > PAYMENT_FEE_MAX_BPS)
    throw new RangeError(`Payment fee rate must be 0–${PAYMENT_FEE_MAX_BPS} bps, got ${input.bps}`);
  const fee = applyBps(Math.max(0, input.base), input.bps);
  return { fee, gstOnFee: applyBps(fee, GST_ON_SERVICES_BPS) };
}

/**
 * Whether moving from one setting to another needs a second person's approval (two-person rule, owner decision 25 Dec
 * 2026): ANY rise of the rate shops pay, and any switch from "NEIKart absorbs" to "shops pay" (even at the same or a
 * 0% rate). Lowering the rate, or switching to "NEIKart absorbs", is cheaper for shops and saves straight away.
 */
export function paymentFeeRiseNeedsApproval(before: PaymentFeeSnapshot, after: PaymentFeeSnapshot): boolean {
  if (after.policy !== "seller") return false;
  return before.policy !== "seller" || after.bps > before.bps;
}

/** "2%" / "2.5%" / "1.75%": the rate as people read it. */
export const feePercentLabel = (bps: number): string => `${Number((bps / 100).toFixed(2))}%`;

/**
 * The rate to print in "Payment fee (2% of online orders) + GST" for a set of orders: the one rate they share, the
 * current rate when none of them had a fee, or null when the rate changed within the period (then no rate is printed).
 */
export function feeRateForLabel(orderBps: readonly number[], currentBps: number): number | null {
  const rates = new Set(orderBps.filter((b) => b > 0));
  if (rates.size === 0) return currentBps;
  return rates.size === 1 ? [...rates][0]! : null;
}

/** "Payment fee (2% of online orders) + GST", in English, for documents (PDFs, files) built outside the i18n catalogue. */
export const paymentFeeLineLabel = (bps: number | null): string =>
  bps == null ? "Payment fee on online orders + GST" : `Payment fee (${feePercentLabel(bps)} of online orders) + GST`;
