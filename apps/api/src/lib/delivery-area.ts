import { sql, type SQL } from "drizzle-orm";
import { needsGstin } from "@toumun/domain";

/** Where an order goes, as far as the shop's delivery area is concerned. */
export interface DeliveryPlace {
  pincode: string;
  locality: string;
}

/**
 * True when the store `s` delivers here (phase1plan.md, onboarding step 4: radius, zones or pincodes).
 * Radius shops check the distance. Pincode and zone (locality) shops check the address; when only a map point is
 * known (a quote before an address is chosen) they fall back to the radius, and the address is checked at checkout.
 */
export function deliversHere(pt: SQL, place: DeliveryPlace | null | undefined): SQL {
  const radius = sql`(${pt} is null or ST_DWithin(s.location, ${pt}, s.delivery_radius_m))`;
  if (!place) return radius;
  const area = sql`(case s.delivery_mode
    when 'pincodes' then ${place.pincode}::text = any(s.delivery_pincodes)
    when 'zones' then lower(${place.locality}::text) = any(select lower(x) from unnest(s.delivery_localities) x)
    else ${radius} end)`;
  // Sellers without a GSTIN only serve Manipur addresses (@toumun/domain gstReach; phase1plan.md L567).
  if (!needsGstin({ pincode: place.pincode })) return area;
  return sql`(${area} and exists (select 1 from sellers gst where gst.id = s.seller_id and nullif(btrim(gst.gstin), '') is not null))`;
}

/** The pincode and locality carried on a customer's point, or null when neither is known (radius check only). */
export function placeOf(
  p: { pincode?: string; locality?: string } | null | undefined,
): DeliveryPlace | null {
  if (!p?.pincode && !p?.locality) return null;
  return { pincode: p.pincode ?? "", locality: p.locality ?? "" };
}

/** `deliversHere` for a customer's point that may carry a pincode and locality. */
export const deliversTo = (
  pt: SQL,
  point: { pincode?: string; locality?: string } | null | undefined,
): SQL => deliversHere(pt, placeOf(point));
