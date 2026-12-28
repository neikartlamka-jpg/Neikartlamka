/**
 * Sellers without a GSTIN only serve Manipur addresses (phase1plan.md L477, L567).
 *
 * A supplier without GST registration may sell through an e-commerce operator only inside its own state:
 * an inter-state sale needs a GSTIN (the s.24(ix) relaxation for e-commerce suppliers covers intra-state
 * supplies only). Every Phase 1 shop is in Churachandpur, Manipur, so a shop with no GSTIN may deliver to a
 * Manipur address and to nowhere else. A shop with a GSTIN is limited only by its delivery area.
 *
 * Pure rule: the API turns it into SQL for listings (lib/delivery-area.ts) and a message at checkout.
 */

/** The state every Phase 1 shop trades from (GST state code 14). */
export const HOME_STATE_CODE = "MN";
export const HOME_STATE_NAME = "Manipur";

/** India Post: every Manipur pincode is 795xxx (795001–795159). */
export const HOME_STATE_PINCODE_PREFIX = "795";

const PINCODE = /^[1-9]\d{5}$/;
/** Ways an address or form may name Manipur: our two-letter code, the GST state code, or the name. */
const HOME_STATE_ALIASES = new Set([HOME_STATE_CODE, "14", HOME_STATE_NAME.toUpperCase()]);

export interface Destination {
  pincode?: string | null;
  /** The address's state ("MN"), when the pincode is missing or unreadable. */
  stateCode?: string | null;
}

/**
 * Whether the address is in Manipur: true or false when its pincode (or failing that its state) says so,
 * null when nothing is known yet (a bare map point before an address is chosen).
 * The pincode wins over the state field because it is the part we check against the India Post directory.
 */
export function isInHomeState(d: Destination | null | undefined): boolean | null {
  const pin = d?.pincode?.replace(/\s/g, "") ?? "";
  if (PINCODE.test(pin)) return pin.startsWith(HOME_STATE_PINCODE_PREFIX);
  const state = d?.stateCode?.trim().toUpperCase() ?? "";
  if (state) return HOME_STATE_ALIASES.has(state);
  return null;
}

/** True when deliveries to this address need the shop to hold a GSTIN (the address is known to be outside Manipur). */
export function needsGstin(d: Destination | null | undefined): boolean {
  return isInHomeState(d) === false;
}

const hasGstin = (gstin: string | null | undefined): boolean => Boolean(gstin?.trim());

export type GstReach = { ok: true } | { ok: false; reason: string };

/**
 * Can this shop deliver here as far as GST goes? (Its delivery area is checked separately.)
 * Unknown addresses pass; checkout always checks again against the full address.
 */
export function gstReach(
  shop: { name: string; gstin: string | null | undefined },
  d: Destination | null | undefined,
): GstReach {
  if (hasGstin(shop.gstin) || !needsGstin(d)) return { ok: true };
  return {
    ok: false,
    reason: `${shop.name} only delivers within ${HOME_STATE_NAME}, so it can't send to this address.`,
  };
}
