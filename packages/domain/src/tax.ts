import { applyBps, type Paise } from "@toumun/utils/money";

/** GST rates in basis points (5%, 18%, 40% slabs since 22 Sep 2025; 0 for exempt goods). */
export const GST_RATES_BPS = [0, 500, 1800, 4000] as const;

/** Prices shown to Indian customers include GST. Extract the tax part from an inclusive amount. */
export function gstFromInclusive(inclusive: Paise, rateBps: number): Paise {
  if (rateBps === 0) return 0;
  return Math.round((inclusive * rateBps) / (10_000 + rateBps));
}

/** GST charged on the platform's commission invoice to the seller. */
export const GST_ON_SERVICES_BPS = 1800;
/** GST TCS under Section 52 (0.5% of net taxable value) — confirm with the CA before launch. */
export const TCS_BPS = 50;
/** Income-tax TDS on e-commerce sales (s.194-O / s.393(1)) — 0.1%, 5% without PAN. */
export const TDS_BPS = 10;
export const TDS_NO_PAN_BPS = 500;

export function tcsOn(netTaxable: Paise, gstRegistered: boolean): Paise {
  return gstRegistered ? applyBps(netTaxable, TCS_BPS) : 0;
}

export function tdsOn(gross: Paise, opts: { hasPan: boolean; exempt: boolean }): Paise {
  if (opts.exempt) return 0;
  return applyBps(gross, opts.hasPan ? TDS_BPS : TDS_NO_PAN_BPS);
}
