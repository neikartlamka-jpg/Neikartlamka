import { sql } from "drizzle-orm";
import type { Db, Tx } from "../db";
import { geoPoint, type Point } from "./sql";

export interface FeeRule {
  ruleId: string;
  scope: "platform" | "zone" | "store";
  /** What this shop's part is charged: the flat fee plus any per-kilometre part for this delivery point. */
  feePaise: number;
  freeAbovePaise: number | null;
  /** The rule's flat part and its optional per-kilometre part (phase2plan.md 4.11, migration 0018). */
  baseFeePaise: number;
  perKmPaise: number | null;
  includedKm: number;
  /** Straight-line shop → delivery point, whole km rounded up; null when the point or the shop's location is unknown. */
  distanceKm: number | null;
}

/** Flat fee + per whole kilometre beyond the included distance. Pure, so the admin preview uses the same sum. */
export function feeWithDistance(base: number, perKmPaise: number | null, includedKm: number, distanceKm: number | null): number {
  if (!perKmPaise || distanceKm == null) return base;
  return base + perKmPaise * Math.max(0, distanceKm - includedKm);
}

/**
 * Which delivery-fee rule prices each shop's part of a cart (phase1plan.md 9.7): a shop exception wins, then a
 * zone rule whose zone covers the delivery point, then the platform rule. A shop with no rule at all keeps its
 * own fee (stores.delivery_fee_paise, set by the admin) — the state before rules existed.
 * Only active rules inside their valid-from / valid-to window count; among equals the newest wins.
 */
export async function resolveDeliveryFeeRules(
  db: Db | Tx,
  storeIds: string[],
  point: Point | null,
): Promise<Map<string, FeeRule>> {
  const out = new Map<string, FeeRule>();
  if (!storeIds.length) return out;
  const pt = geoPoint(point);
  const r = await db.execute<{
    id: string;
    scope: FeeRule["scope"];
    store_id: string | null;
    fee_paise: string;
    free_above_paise: string | null;
    per_km_paise: string | null;
    included_km: number;
  }>(sql`
    select r.id, r.scope, r.store_id, r.fee_paise, r.free_above_paise, r.per_km_paise, r.included_km
    from delivery_fee_rules r left join delivery_zones z on z.id = r.zone_id
    where r.active and r.valid_from <= now() and (r.valid_to is null or r.valid_to > now())
      and (
        r.scope = 'platform'
        or (r.scope = 'store' and r.store_id = any(${`{${storeIds.join(",")}}`}::uuid[]))
        or (r.scope = 'zone' and z.active and ${pt} is not null and ST_Covers(z.area, ${pt}))
      )
    order by r.updated_at desc, r.id desc`);
  const pick = (scope: FeeRule["scope"], storeId?: string) =>
    r.rows.find((x) => x.scope === scope && (scope !== "store" || x.store_id === storeId));
  // Distances only when a per-kilometre rule could apply (one query for every shop).
  const km = new Map<string, number>();
  if (point && r.rows.some((x) => x.per_km_paise != null)) {
    const d = await db.execute<{ id: string; m: number | null }>(sql`
      select id, ST_Distance(location, ${pt}) as m from stores where id = any(${`{${storeIds.join(",")}}`}::uuid[])`);
    for (const x of d.rows) if (x.m != null) km.set(x.id, Math.ceil(Number(x.m) / 1000));
  }
  for (const storeId of storeIds) {
    const hit = pick("store", storeId) ?? pick("zone") ?? pick("platform");
    if (hit) {
      const base = Number(hit.fee_paise);
      const perKm = hit.per_km_paise == null ? null : Number(hit.per_km_paise);
      const distanceKm = km.get(storeId) ?? null;
      out.set(storeId, {
        ruleId: hit.id,
        scope: hit.scope,
        feePaise: feeWithDistance(base, perKm, hit.included_km, distanceKm),
        freeAbovePaise: hit.free_above_paise == null ? null : Number(hit.free_above_paise),
        baseFeePaise: base,
        perKmPaise: perKm,
        includedKm: hit.included_km,
        distanceKm,
      });
    }
  }
  return out;
}

/** A delivery charge: a flat fee per shop in the order, waived when that shop's part reaches `freeAbovePaise`. */
export interface ShopFee {
  feePaise: number;
  freeAbovePaise: number | null;
}

export interface ResolvedFee extends ShopFee {
  /** The rule that set it; null when the shop's own fee applies. */
  ruleId: string | null;
  /** "shop": no rule applies, so the shop's own admin-set fee (stores.delivery_fee_paise). */
  scope: FeeRule["scope"] | "shop";
}

/** One shop's charge: its rule when one applies, else its own fee. Checkout and every display go through this. */
export function effectiveFee(rule: FeeRule | undefined, own: ShopFee): ResolvedFee {
  return rule
    ? { feePaise: rule.feePaise, freeAbovePaise: rule.freeAbovePaise, ruleId: rule.ruleId, scope: rule.scope }
    : { feePaise: own.feePaise, freeAbovePaise: own.freeAbovePaise, ruleId: null, scope: "shop" };
}

/** Anything that shows a shop's delivery charge before the cart (StoreCard and its extensions). */
export interface FeeShown {
  id: string;
  deliveryFeePaise: number;
  freeDeliveryAbovePaise: number | null;
}

/**
 * Sets the delivery charge on every shop card in a response to the fee checkout will charge at this point
 * (phase1plan.md 9.7: product page, shop cards and pages, compare, home). The cards arrive carrying the shop's
 * own fee and are updated in place. One query for all of them: call it once per request with every card.
 */
export async function applyDisplayFees<T extends FeeShown>(
  db: Db | Tx,
  point: Point | null | undefined,
  cards: T[],
): Promise<T[]> {
  if (!cards.length) return cards;
  const rules = await resolveDeliveryFeeRules(db, [...new Set(cards.map((c) => c.id))], point ?? null);
  for (const c of cards) {
    const f = effectiveFee(rules.get(c.id), { feePaise: c.deliveryFeePaise, freeAbovePaise: c.freeDeliveryAbovePaise });
    c.deliveryFeePaise = f.feePaise;
    c.freeDeliveryAbovePaise = f.freeAbovePaise;
  }
  return cards;
}

/**
 * The charge a shop's customers pay, for the seller's read-only "Delivery charge" in My store: the rule at the
 * shop's own location (shop exception, then the zone the shop is in, then the platform rule), else the shop's own
 * fee. `variesByZone` is true when zone rules are live and no shop exception overrides them, so the charge a
 * customer pays depends on where they are and the seller is told so.
 */
export async function shopDeliveryCharge(
  db: Db | Tx,
  storeId: string,
): Promise<ResolvedFee & { variesByZone: boolean }> {
  const r = await db.execute<{
    lng: number;
    lat: number;
    delivery_fee_paise: string;
    free_delivery_above_paise: string | null;
    zone_rules: number;
  }>(sql`
    select ST_X(s.location::geometry) as lng, ST_Y(s.location::geometry) as lat, s.delivery_fee_paise, s.free_delivery_above_paise,
      (select count(*)::int from delivery_fee_rules r join delivery_zones z on z.id = r.zone_id
        where r.scope = 'zone' and r.active and z.active and r.valid_from <= now() and (r.valid_to is null or r.valid_to > now())) as zone_rules
    from stores s where s.id = ${storeId}`);
  const s = r.rows[0];
  if (!s) throw new Error("Shop not found");
  const rules = await resolveDeliveryFeeRules(db, [storeId], { lng: Number(s.lng), lat: Number(s.lat) });
  const fee = effectiveFee(rules.get(storeId), {
    feePaise: Number(s.delivery_fee_paise),
    freeAbovePaise: s.free_delivery_above_paise == null ? null : Number(s.free_delivery_above_paise),
  });
  // The charge depends on where the customer is when zone rules are live (and no shop exception overrides them),
  // or when the rule adds a per-kilometre part.
  const perKm = (rules.get(storeId)?.perKmPaise ?? 0) > 0;
  return { ...fee, variesByZone: (fee.scope !== "store" && s.zone_rules > 0) || perKm };
}
