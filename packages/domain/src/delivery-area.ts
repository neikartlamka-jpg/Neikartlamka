/**
 * A shop's delivery area (phase1plan.md, onboarding step 4): within a distance of the shop, chosen pincodes or
 * chosen localities. Shared by the seller website, the seller app and the admin's "Register a seller", so the
 * three check it the same way; the API checks it again (contracts ShopInput).
 */

export const DELIVERY_AREA_MODES = ["radius", "pincodes", "zones"] as const;
export type DeliveryAreaMode = (typeof DELIVERY_AREA_MODES)[number];

/** The distances offered in the "How far you deliver" list, in metres. */
export const DELIVERY_RADII_M = [1000, 2000, 3000, 5000, 8000, 10000] as const;

/** At most this many pincodes per shop (contracts ShopInput). */
export const MAX_DELIVERY_PINCODES = 50;

/** "795 128" → "795128"; null when it isn't a 6-digit Indian pincode. */
export function normalisePincode(raw: string): string | null {
  const pin = raw.replace(/\s/g, "");
  return /^[1-9]\d{5}$/.test(pin) ? pin : null;
}

/** What is missing from the chosen area before it can be saved, or null when it is fine. */
export function deliveryAreaProblem(
  mode: DeliveryAreaMode,
  pincodes: readonly string[],
  zones: readonly string[],
): "noPincode" | "noZone" | null {
  if (mode === "pincodes" && pincodes.length === 0) return "noPincode";
  if (mode === "zones" && zones.length === 0) return "noZone";
  return null;
}
