import { formatMessage, type Values } from "./format";
import { seller } from "./messages/en-seller";

/**
 * Seller Hub, seller app and rider copy (plan §3.10: copy lives in packages/i18n). English ships first; a translated catalogue can be
 * added later the same way as the customer languages. Kept apart from the customer catalogue so it never
 * reaches shoppers' browsers.
 */
export const sellerMessages = seller;
export type SellerKey = keyof typeof seller;

/** Translate a seller message: `ts("seller.orders.title")`, `ts("seller.orders.count", { count: 3 })`. */
export function ts(key: SellerKey, values?: Values): string {
  return formatMessage(seller[key], values, "en");
}

/**
 * "Payment fee (2% of online orders) + GST" (docs/adr/017-payment-fee.md): the one label for the payment fee line on
 * the seller website, the seller app and the statement files. `bps` null: the rate changed within the period, so
 * none is printed. Pick the rate with feeRateForLabel() from @toumun/domain.
 */
export function paymentFeeLabel(bps: number | null): string {
  return bps == null
    ? ts("seller.payouts.paymentFeeLineAnyRate")
    : ts("seller.payouts.paymentFeeLine", { rate: `${Number((bps / 100).toFixed(2))}%` });
}
