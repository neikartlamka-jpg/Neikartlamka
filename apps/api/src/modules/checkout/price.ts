import { sql } from "drizzle-orm";
import { getExpressConfig } from "../../lib/express-settings";
import { bestPromotion, codEligibility, DEFAULT_COD_SETTINGS, deliveryEstimate, expressEligible, gstReach, priceCart, type CodSettings, type Coupon, type PricedCart, type Promotion } from "@toumun/domain";
import type { Quote } from "@toumun/contracts";
import type { Db, Tx } from "../../db";
import { geoPoint, type Point } from "../../lib/sql";
import { deliversHere, type DeliveryPlace } from "../../lib/delivery-area";
import { effectiveFee, resolveDeliveryFeeRules } from "../../lib/delivery-fees";
import { LIVE_REDEMPTION, PHONE_KEY_SQL, phoneKey } from "../../lib/coupon-usage";

type Exec = Db | Tx;

export type CartRow = {
  variant_id: string;
  sku: string;
  options: Record<string, string>;
  price_paise: string;
  mrp_paise: string;
  v_active: boolean;
  product_id: string;
  slug: string;
  title: string;
  p_status: string;
  p_deleted: boolean;
  gst_rate_bps: number;
  hsn_code: string | null;
  category_path: string;
  return_window_days: number;
  store_id: string;
  store_name: string;
  store_slug: string;
  delivery_fee_paise: string;
  free_delivery_above_paise: string | null;
  min_order_paise: string;
  prep_minutes: number;
  is_open: boolean;
  condition: "like_new" | "good" | "fair" | "for_parts" | null;
  /** Made to order: days the seller needs before delivery (null: in stock). */
  made_to_order_days: number | null;
  seller_id: string;
  seller_status: string;
  gstin: string | null;
  pan_last4: string | null;
  tds_exempt: boolean;
  /** The platform's own store (phase2plan.md 4.18): no commission, booked as own sales revenue. */
  is_platform_owned: boolean;
  available: number;
  image_key: string | null;
  distance_m: number | null;
  deliverable: boolean;
}

export async function loadCartRows(db: Exec, variantIds: string[], point: Point | null, place: DeliveryPlace | null = null): Promise<Map<string, CartRow>> {
  const pt = geoPoint(point);
  const r = await db.execute<CartRow>(sql`
    select v.id as variant_id, v.sku, v.options, v.price_paise, v.mrp_paise, v.is_active as v_active,
      p.id as product_id, p.slug, p.title, p.status as p_status, (p.deleted_at is not null) as p_deleted, p.gst_rate_bps, p.hsn_code,
      c.path::text as category_path, c.return_window_days,
      s.id as store_id, s.name as store_name, s.slug as store_slug, s.delivery_fee_paise, s.free_delivery_above_paise,
      s.min_order_paise, s.prep_minutes, s.is_open, p.condition, p.made_to_order_days,
      se.id as seller_id, se.status as seller_status, se.gstin, se.pan_last4, se.tds_exempt, se.is_platform_owned,
      greatest(coalesce(i.on_hand - i.reserved, 0), 0)::int as available,
      (select storage_key from media m where m.owner_type = 'product' and m.owner_id = p.id and m.status = 'ready' order by m.sort limit 1) as image_key,
      case when ${pt} is null then null else ST_Distance(s.location, ${pt}) end as distance_m,
      ${deliversHere(pt, place)} as deliverable
    from product_variants v
    join products p on p.id = v.product_id
    join categories c on c.id = p.category_id
    join stores s on s.id = p.store_id and s.deleted_at is null
    join sellers se on se.id = s.seller_id
    left join inventory i on i.variant_id = v.id
    where v.id = any(${`{${variantIds.join(",")}}`}::uuid[])`);
  return new Map(r.rows.map((row) => [row.variant_id, row]));
}

/**
 * The coupon behind a code, with how many uses are left overall, for this customer, for the delivery phone number
 * and for this browser or app install (phase2plan.md 4.9). Archived coupons don't exist for customers.
 */
export async function loadCoupon(
  db: Exec,
  code: string | undefined,
  userId: string | null,
  who: { phone?: string | null; verifiedPhone?: string | null; deviceId?: string | null } = {},
): Promise<Coupon | null> {
  if (!code) return null;
  const phone = phoneKey(who.phone);
  const verified = phoneKey(who.verifiedPhone);
  const device = who.deviceId ?? null;
  const r = await db.execute<{
    id: string; code: string; type: Coupon["type"]; value: number; max_discount_paise: string | null; min_order_paise: string; funded_by: "platform" | "seller";
    store_id: string | null; category_path: string | null; first_order_only: boolean; limit_total: number | null; limit_per_user: number;
    limit_per_phone: number | null; limit_per_device: number | null;
    valid_from: Date; valid_to: Date | null; is_active: boolean; used_total: number; used_by_user: number; used_by_phone: number;
    used_by_verified_phone: number; used_by_device: number;
  }>(sql`
    select c.*,
      (select count(*)::int from coupon_redemptions r where r.coupon_id = c.id and ${LIVE_REDEMPTION("r")}) as used_total,
      (select count(*)::int from coupon_redemptions r where r.coupon_id = c.id and r.user_id = ${userId} and ${LIVE_REDEMPTION("r")}) as used_by_user,
      -- A phone number's uses: orders delivered to it, and orders by the account that has it as its verified number.
      (select count(*)::int from coupon_redemptions r left join users u on u.id = r.user_id and u.phone_number_verified
        where r.coupon_id = c.id and (r.phone = ${phone} or ${PHONE_KEY_SQL("u.phone_number")} = ${phone}) and ${LIVE_REDEMPTION("r")}) as used_by_phone,
      (select count(*)::int from coupon_redemptions r left join users u on u.id = r.user_id and u.phone_number_verified
        where r.coupon_id = c.id and (r.phone = ${verified} or ${PHONE_KEY_SQL("u.phone_number")} = ${verified}) and ${LIVE_REDEMPTION("r")}) as used_by_verified_phone,
      (select count(*)::int from coupon_redemptions r where r.coupon_id = c.id and r.device_id = ${device} and ${LIVE_REDEMPTION("r")}) as used_by_device
    from coupons c where c.code = ${code} and c.archived_at is null limit 1`);
  const c = r.rows[0];
  if (!c) return null;
  return {
    code: c.code,
    type: c.type,
    value: c.value,
    maxDiscountPaise: c.max_discount_paise == null ? null : Number(c.max_discount_paise),
    minOrderPaise: Number(c.min_order_paise),
    fundedBy: c.funded_by,
    storeId: c.store_id,
    categoryPath: c.category_path,
    firstOrderOnly: c.first_order_only,
    validFrom: new Date(c.valid_from),
    validTo: c.valid_to ? new Date(c.valid_to) : null,
    isActive: c.is_active,
    usesLeft: c.limit_total == null ? null : c.limit_total - c.used_total,
    usesLeftForUser: userId ? c.limit_per_user - c.used_by_user : null,
    // Both the delivery phone and the buyer's verified phone are checked; the limit applies once either reaches it.
    usesLeftForPhone:
      c.limit_per_phone != null && (phone || verified)
        ? c.limit_per_phone - Math.max(phone ? c.used_by_phone : 0, verified ? c.used_by_verified_phone : 0)
        : null,
    usesLeftForDevice: c.limit_per_device != null && device ? c.limit_per_device - c.used_by_device : null,
    // A per-device limit can't be checked without the browser's or app install's id: refuse rather than skip it.
    deviceMissing: c.limit_per_device != null && !device,
  };
}

export type LivePromotion = Promotion & { productId: string };

/**
 * Offers running now for these products: the shop's own approved offers, and NEIKart's special offers on the
 * product or its category (platform-funded, phase2plan.md 4.9). `bestPromotion` re-checks status and dates, so an
 * offer that ends mid-checkout is never applied; the customer gets the one that saves most (they never stack).
 */
export async function loadPromotions(db: Exec, productIds: string[]): Promise<Map<string, LivePromotion[]>> {
  const out = new Map<string, LivePromotion[]>();
  if (productIds.length === 0) return out;
  const ids = sql`${`{${[...new Set(productIds)].join(",")}}`}::uuid[]`;
  const r = await db.execute<{
    product_id: string; id: string; title: string; kind: "percent" | "flat"; value: number; starts_at: Date; ends_at: Date;
    status: Promotion["status"]; max_paise: string | null; funded_by: "seller" | "platform";
  }>(sql`
    select pp.product_id, pr.id, pr.title, pr.kind, pr.value, pr.starts_at, pr.ends_at, pr.status, null as max_paise, 'seller' as funded_by
    from promotion_products pp
    join promotions pr on pr.id = pp.promotion_id
    join products p on p.id = pp.product_id and p.store_id = pr.store_id
    where pp.product_id = any(${ids})
      and pr.status = 'approved' and pr.starts_at <= now() and pr.ends_at > now()
    union all
    select p.id as product_id, so.id, so.title, so.kind, so.value, so.starts_at, so.ends_at, 'approved' as status, so.max_discount_paise as max_paise, 'platform' as funded_by
    from products p join categories c on c.id = p.category_id
    join special_offers so on so.archived_at is null and so.status in ('scheduled', 'active') and so.starts_at <= now() and so.ends_at > now()
      and (exists (select 1 from special_offer_products sp where sp.offer_id = so.id and sp.product_id = p.id)
        or (so.category_id is not null and c.path <@ (select path from categories where id = so.category_id)))
    where p.id = any(${ids})`);
  for (const x of r.rows) {
    const list = out.get(x.product_id) ?? [];
    list.push({
      productId: x.product_id,
      id: x.id,
      title: x.title,
      kind: x.kind,
      value: x.value,
      startsAt: new Date(x.starts_at),
      endsAt: new Date(x.ends_at),
      status: x.status,
      maxDiscountPaise: x.max_paise == null ? null : Number(x.max_paise),
      fundedBy: x.funded_by,
    });
    out.set(x.product_id, list);
  }
  return out;
}

export async function codSettings(db: Exec): Promise<CodSettings & { feePaise: number }> {
  const r = await db.execute<{ value: Partial<CodSettings> & { feePaise?: number } }>(sql`select value from settings where key = 'cod'`);
  const v = r.rows[0]?.value ?? {};
  return { ...DEFAULT_COD_SETTINGS, ...v, feePaise: v.feePaise ?? 0 };
}

export interface PricedResult {
  quote: Quote;
  priced: PricedCart;
  rows: Map<string, CartRow>;
  lines: { variantId: string; qty: number }[];
  /** Per store: the delivery_fee_rules row that set its fee (null: the shop's own fee). Stored on the order. */
  deliveryFeeRuleIds: Map<string, string | null>;
  /** Per variant: the seller offer (or NEIKart special offer) that priced the line, if any. Stored on the order line. */
  promotionIds: Map<string, string>;
  /** Variants priced by a NEIKart special offer: the shop is paid as if there were no offer. */
  platformOfferVariants: Set<string>;
  /** A coupon code was given and no such code exists (counts towards the guessing limit, lib/coupon-guard.ts). */
  unknownCoupon: boolean;
}

/**
 * Loads, validates and prices a cart. Used by the quote (display) and by order placement
 * (inside the transaction), so what the customer sees is exactly what they are charged.
 */
export async function priceLines(
  db: Exec,
  opts: {
    lines: { variantId: string; qty: number }[];
    couponCode?: string;
    paymentMethod: "online" | "cod";
    point: Point | null;
    /** The delivery address's pincode and locality, for shops that deliver to chosen pincodes or localities. */
    place?: DeliveryPlace | null;
    /** verifiedPhone: the account's verified phone number, for per-phone coupon limits and first-order codes. */
    user: { id: string; createdAt: Date; codBlocked: boolean; verifiedPhone?: string | null } | null;
    /** The delivery address is in a Lamka town locality (localities.is_express). */
    expressLocality?: boolean;
    /** For coupons limited per phone number (the delivery address's) and per device (phase2plan.md 4.9). */
    phone?: string | null;
    deviceId?: string | null;
  },
): Promise<PricedResult> {
  // Merge duplicate variants.
  const merged = new Map<string, number>();
  for (const l of opts.lines) merged.set(l.variantId, Math.min(10, (merged.get(l.variantId) ?? 0) + l.qty));
  const lines = [...merged].map(([variantId, qty]) => ({ variantId, qty }));

  const [rows, coupon, cod, history] = await Promise.all([
    loadCartRows(db, lines.map((l) => l.variantId), opts.point, opts.place ?? null),
    loadCoupon(db, opts.couponCode, opts.user?.id ?? null, {
      phone: opts.phone,
      verifiedPhone: opts.user?.verifiedPhone ?? null,
      deviceId: opts.deviceId,
    }),
    codSettings(db),
    opts.user
      ? db.execute<{ orders: number; open_cod: number; refused: number }>(sql`
          select count(*) filter (where o.payment_status <> 'failed')::int
              -- First-order codes go by the verified phone too: an earlier order by another account delivered to
              -- this number (a second account, or one made after deleting the old) means this isn't a first order.
              + ${phoneKey(opts.user.verifiedPhone) ? sql`(select count(*)::int from orders po where po.user_id <> ${opts.user.id} and po.payment_status <> 'failed'
                  and ${PHONE_KEY_SQL("po.address->>'phone'")} = ${phoneKey(opts.user.verifiedPhone)})` : sql`0`} as orders,
            count(*) filter (where o.payment_method = 'cod' and exists (
              select 1 from seller_orders so where so.order_id = o.id and so.status in ('confirmed','accepted','packed','ready_for_pickup','out_for_delivery')))::int as open_cod,
            (select count(*)::int from seller_orders so join orders o2 on o2.id = so.order_id where o2.user_id = ${opts.user.id} and so.status in ('rto_initiated','rto_delivered') and o2.payment_method = 'cod') as refused
          from orders o where o.user_id = ${opts.user.id}`)
      : Promise.resolve(null),
  ]);

  const at = new Date();
  const promos = await loadPromotions(db, [...rows.values()].map((r) => r.product_id));
  const offerFor = (r: CartRow) => bestPromotion(Number(r.price_paise), promos.get(r.product_id) ?? [], at);

  const problems: string[] = [];
  const usable = lines.filter((l) => {
    const r = rows.get(l.variantId);
    return r && r.v_active && r.p_status === "active" && !r.p_deleted && r.seller_status === "active" && r.available > 0;
  });

  const storeIds = [...new Set(usable.map((l) => rows.get(l.variantId)!.store_id))];
  const isFirstOrder = (history?.rows[0]?.orders ?? 0) === 0;
  // Delivery charges come from the admin's rules (phase1plan.md 9.7); a shop without one keeps its own fee.
  const feeRules = await resolveDeliveryFeeRules(db, storeIds, opts.point);
  // A delivery zone can ask for a minimum order (admin.delivery.saveZone); the higher of it and the shop's own applies.
  const zoneMinOrder = opts.point
    ? Number((await db.execute<{ m: string | null }>(sql`
        select max(min_order_paise) as m from delivery_zones where store_id is null and active and ST_Covers(area, ${geoPoint(opts.point)})`)).rows[0]?.m ?? 0)
    : 0;
  const minOrderOf = (r: CartRow) => Math.max(Number(r.min_order_paise), zoneMinOrder);
  // The same resolution the product page, shop cards and compare show (lib/delivery-fees.ts applyDisplayFees).
  const feeFor = (r: CartRow) => {
    const f = effectiveFee(feeRules.get(r.store_id), {
      feePaise: Number(r.delivery_fee_paise),
      freeAbovePaise: r.free_delivery_above_paise == null ? null : Number(r.free_delivery_above_paise),
    });
    return { fee: f.feePaise, freeAbove: f.freeAbovePaise, ruleId: f.ruleId };
  };
  // A shop's part waits for its longest made-to-order item: its own time, never within the hour.
  const madeToOrderDays = new Map<string, number>();
  for (const l of usable) {
    const r = rows.get(l.variantId)!;
    if (r.made_to_order_days) madeToOrderDays.set(r.store_id, Math.max(madeToOrderDays.get(r.store_id) ?? 0, r.made_to_order_days));
  }

  const priced = priceCart({
    lines: usable.map((l) => {
      const r = rows.get(l.variantId)!;
      return {
        variantId: l.variantId,
        storeId: r.store_id,
        categoryPath: r.category_path,
        qty: Math.min(l.qty, r.available),
        unitPrice: Number(r.price_paise),
        unitMrp: Number(r.mrp_paise),
        gstRateBps: r.gst_rate_bps,
        promoUnitDiscount: offerFor(r)?.unitDiscount ?? 0,
      };
    }),
    stores: storeIds.map((id) => {
      const r = [...rows.values()].find((x) => x.store_id === id)!;
      const f = feeFor(r);
      return { storeId: id, deliveryFee: f.fee, freeDeliveryAbove: f.freeAbove, minOrder: minOrderOf(r) };
    }),
    coupon,
    isFirstOrder,
    paymentMethod: opts.paymentMethod,
    codFee: cod.feePaise,
    at,
  });

  if (opts.couponCode && !coupon) problems.push(`“${opts.couponCode}” isn't a valid code.`);

  // 1-hour delivery: only where it can be kept (phase1plan.md 9.12).
  // Riders on duty are counted only among active riders; hours, last order time and longest preparation are the admin's (admin.delivery.expressSettings).
  const ridersOnDuty = opts.expressLocality
    ? ((await db.execute<{ n: number }>(sql`select count(*)::int as n from rider_shifts rs join users u on u.id = rs.user_id
        where rs.on_duty and not u.banned and ',' || u.role || ',' like '%,rider,%'`)).rows[0]?.n ?? 0)
    : 0;
  const expressConfig = opts.expressLocality ? await getExpressConfig(db) : undefined;
  const express = new Set(
    [...rows.values()]
      .filter((r) => r.deliverable && expressEligible({ localityIsExpress: Boolean(opts.expressLocality), storeOpen: r.is_open, prepMinutes: r.prep_minutes, ridersOnDuty, madeToOrderDays: madeToOrderDays.get(r.store_id), config: expressConfig }))
      .map((r) => r.store_id),
  );

  // Build the display quote, store by store, keeping unusable lines with their problem.
  const stores: Quote["stores"] = [];
  const storeOrder = [...new Set(lines.map((l) => rows.get(l.variantId)?.store_id).filter((x): x is string => !!x))];
  for (const sid of storeOrder) {
    const ps = priced.stores.find((s) => s.storeId === sid);
    const storeLines = lines.filter((l) => rows.get(l.variantId)?.store_id === sid);
    const first = rows.get(storeLines[0]!.variantId)!;
    const quoteLines = storeLines.map((l) => {
      const r = rows.get(l.variantId)!;
      const pl = ps?.lines.find((x) => x.variantId === l.variantId);
      let problem: string | null = null;
      if (!r.v_active || r.p_status !== "active" || r.p_deleted || r.seller_status !== "active") problem = "No longer sold";
      else if (r.available <= 0) problem = "Out of stock";
      else if (r.available < l.qty) problem = `Only ${r.available} left — we've lowered the quantity`;
      const offer = offerFor(r);
      return {
        variantId: l.variantId,
        productSlug: r.slug,
        title: r.title,
        variantLabel: Object.values(r.options ?? {}).join(" · ") || null,
        imageKey: r.image_key,
        qty: pl?.qty ?? l.qty,
        available: r.available,
        unitPricePaise: Number(r.price_paise) - (offer?.unitDiscount ?? 0),
        unitMrpPaise: Number(r.mrp_paise),
        offer: offer ? { title: offer.promotion.title, unitPriceBeforePaise: Number(r.price_paise), endsAt: offer.promotion.endsAt.toISOString() } : null,
        lineTotalPaise: pl?.lineTotal ?? 0,
        problem,
        condition: r.condition,
      };
    });
    if (!first.deliverable) {
      // A shop without a GSTIN can't send outside Manipur (deliversHere already said no); say why.
      const gst = gstReach({ name: first.store_name, gstin: first.gstin }, opts.place);
      problems.push(gst.ok ? `${first.store_name} doesn't deliver to this address.` : gst.reason);
    }
    if (ps?.belowMinOrder) problems.push(`${first.store_name} needs a minimum order of ₹${minOrderOf(first) / 100}.`);
    stores.push({
      storeId: sid,
      name: first.store_name,
      slug: first.store_slug,
      etaShort: express.has(sid)
        ? "Within 1 hour"
        : deliveryEstimate({ prepMinutes: first.prep_minutes, distanceM: first.distance_m, madeToOrderDays: madeToOrderDays.get(sid) }).short,
      express: express.has(sid),
      deliverable: first.deliverable,
      lines: quoteLines,
      subtotalPaise: ps?.subtotal ?? 0,
      deliveryFeePaise: ps?.deliveryFee ?? 0,
      freeDeliveryAbovePaise: feeFor(first).freeAbove,
      minOrderPaise: minOrderOf(first),
      belowMinOrder: ps?.belowMinOrder ?? false,
    });
  }
  if (usable.length === 0) problems.push("Nothing in your cart can be ordered right now.");

  const codDecision = opts.user
    ? codEligibility(cod, {
        orderTotal: priced.total,
        accountCreatedAt: opts.user.createdAt,
        openCodOrders: history?.rows[0]?.open_cod ?? 0,
        refusedDeliveries: history?.rows[0]?.refused ?? 0,
        codBlocked: opts.user.codBlocked,
        pincodeAllowsCod: true,
        now: new Date(),
      })
    : priced.total > cod.maxOrderPaise
      ? { allowed: false as const, reason: `Cash on delivery is for orders up to ₹${cod.maxOrderPaise / 100}. Please pay online.` }
      : { allowed: true as const };

  const deliveryFeeRuleIds = new Map(storeIds.map((id) => [id, feeRules.get(id)?.ruleId ?? null]));
  const promotionIds = new Map<string, string>();
  const platformOfferVariants = new Set<string>();
  for (const l of usable) {
    const offer = offerFor(rows.get(l.variantId)!);
    if (offer && offer.unitDiscount > 0) {
      promotionIds.set(l.variantId, offer.promotion.id);
      if (offer.promotion.fundedBy === "platform") platformOfferVariants.add(l.variantId);
    }
  }

  return {
    rows,
    lines,
    deliveryFeeRuleIds,
    promotionIds,
    platformOfferVariants,
    priced,
    unknownCoupon: Boolean(opts.couponCode) && !coupon,
    quote: {
      stores,
      itemCount: priced.stores.reduce((n, s) => n + s.lines.reduce((m, l) => m + l.qty, 0), 0),
      mrpTotalPaise: priced.mrpTotal,
      subtotalPaise: priced.subtotal,
      offerDiscountPaise: priced.promoDiscount,
      couponCode: coupon && !priced.couponMessage ? coupon.code : null,
      couponDiscountPaise: priced.couponDiscount,
      couponMessage: priced.couponMessage,
      deliveryFeePaise: priced.deliveryFee,
      codFeePaise: priced.codFee,
      savingsPaise: priced.savings,
      totalPaise: priced.total,
      cod: codDecision.allowed ? { allowed: true, reason: null } : { allowed: false, reason: codDecision.reason },
      problems,
    },
  };
}
