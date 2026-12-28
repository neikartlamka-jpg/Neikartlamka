import { applyBps, sum, type Paise } from "@toumun/utils/money";
import { paymentFeeFor, type PaymentFeeSnapshot } from "./payment-fee";
import { gstFromInclusive, GST_ON_SERVICES_BPS, tcsOn, tdsOn } from "./tax";

export interface PayableLine {
  /** Sale value after seller-funded discounts (GST inclusive). */
  saleValue: Paise;
  gstRateBps: number;
  commission: Paise;
}

export interface PayableInput {
  lines: readonly PayableLine[];
  seller: {
    gstRegistered: boolean;
    hasPan: boolean;
    tdsExempt: boolean;
    /**
     * The platform's own store (phase2plan.md 4.18): its sales are the platform's own revenue, so there is no
     * commission, no GST on commission and no TCS/TDS (those apply to sales made on behalf of other sellers).
     */
    platformOwned?: boolean;
  };
  /**
   * The payment fee setting snapshotted on the order and how the customer paid (docs/adr/017-payment-fee.md).
   * Omitted: no payment fee (the behaviour before 25 Dec 2026).
   */
  paymentFee?: PaymentFeeSnapshot & { paymentMethod: "online" | "cod" };
}

export interface PayableBreakdown {
  gross: Paise;
  commission: Paise;
  gstOnCommission: Paise;
  tcs: Paise;
  tds: Paise;
  /** Payment fee on an online order (0 for cash on delivery, the own store, or when NEIKart absorbs it). */
  paymentFee: Paise;
  gstOnPaymentFee: Paise;
  payable: Paise;
}

/**
 * What the seller is paid for one seller order:
 * sale value − commission − GST on commission − payment fee − GST on payment fee − TCS − TDS.
 * Commission and the payment fee are both worked out on the sale value, independently.
 * Delivery fees and platform-funded discounts stay with the platform.
 */
export function sellerPayable({ lines, seller, paymentFee: feeSetting }: PayableInput): PayableBreakdown {
  const gross = sum(lines.map((l) => l.saleValue));
  if (seller.platformOwned)
    return { gross, commission: 0, gstOnCommission: 0, tcs: 0, tds: 0, paymentFee: 0, gstOnPaymentFee: 0, payable: gross };
  const commission = sum(lines.map((l) => l.commission));
  const gstOnCommission = applyBps(commission, GST_ON_SERVICES_BPS);
  const netTaxable = gross - sum(lines.map((l) => gstFromInclusive(l.saleValue, l.gstRateBps)));
  const tcs = tcsOn(netTaxable, seller.gstRegistered);
  const tds = tdsOn(gross, { hasPan: seller.hasPan, exempt: seller.tdsExempt });
  const fee = feeSetting ? paymentFeeFor({ ...feeSetting, base: gross }) : { fee: 0, gstOnFee: 0 };
  const payable = Math.max(0, gross - commission - gstOnCommission - fee.fee - fee.gstOnFee - tcs - tds);
  return { gross, commission, gstOnCommission, tcs, tds, paymentFee: fee.fee, gstOnPaymentFee: fee.gstOnFee, payable };
}
