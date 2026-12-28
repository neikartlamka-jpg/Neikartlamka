/**
 * Catalogue discovery: brands, comparison and the extra home page rows
 * (featured, best-selling, special offers, trusted sellers). phase1plan.md "catalog" module.
 */
import { sql } from "drizzle-orm";
import { deliveryEstimate } from "@toumun/domain";
import type { CompareItem, ProductCard, StoreCard } from "@toumun/contracts";
import { discountPercent } from "@toumun/utils/money";
import type { Db } from "../../db";
import { deliversTo } from "../../lib/delivery-area";
import { effectiveFee, resolveDeliveryFeeRules } from "../../lib/delivery-fees";
import { geoPoint, type Point } from "../../lib/sql";
import { os } from "../../orpc";
import { isSecondHandSql, listProducts, storeColumns, toStoreCard, type StoreRow } from "./repo";

/** Settings key holding the admin-chosen "Featured" product ids, in display order. */
export const FEATURED_KEY = "home_featured";

export async function featuredIds(db: Db): Promise<string[]> {
  const r = await db.execute<{ value: { productIds?: unknown } }>(
    sql`select value from settings where key = ${FEATURED_KEY}`,
  );
  const ids = r.rows[0]?.value?.productIds;
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [];
}

const idArray = (ids: string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`;

/** Admin-chosen items first; with none chosen, well-reviewed items (4.5+ from 10+ ratings). */
export async function featuredProducts(
  db: Db,
  point: Point | null | undefined,
  limit = 12,
): Promise<ProductCard[]> {
  const ids = await featuredIds(db);
  if (ids.length) {
    const r = await listProducts(db, {
      point,
      where: [sql`p.id = any(${idArray(ids)})`],
      relevance: sql`(-array_position(${idArray(ids)}, p.id))`,
      limit,
    });
    if (r.items.length) return r.items;
  }
  const r = await listProducts(db, {
    point,
    where: [sql`p.rating_avg >= 4.5`, sql`p.rating_count >= 10`, sql`not ${isSecondHandSql}`],
    sort: "rating",
    limit,
  });
  return r.items;
}

/** Units sold in real orders over 90 days (cancelled and refused ones left out); second-hand items excluded. */
export async function bestSelling(
  db: Db,
  point: Point | null | undefined,
  limit = 12,
): Promise<ProductCard[]> {
  const sold = sql`(select coalesce(sum(oi.qty), 0) from order_items oi join seller_orders so on so.id = oi.seller_order_id
    where oi.product_id = p.id and so.created_at > now() - interval '90 days'
      and so.status not in ('payment_pending', 'cancelled', 'rejected', 'rto_initiated', 'rto_delivered', 'refunded'))`;
  const r = await listProducts(db, {
    point,
    where: [sql`not ${isSecondHandSql}`, sql`(${sold} > 0 or p.sold_count > 0)`],
    // Real orders first; the seeded/imported sold count breaks ties for a young marketplace.
    relevance: sql`(${sold} * 1000 + p.sold_count)`,
    limit,
  });
  return r.items;
}

/**
 * Products on offer now: NEIKart's special offers (phase2plan.md 4.9, which fill the homepage "Special offers"
 * section) first, then live admin-approved seller promotions.
 */
export async function specialOffers(
  db: Db,
  point: Point | null | undefined,
  limit = 12,
  opts: { pinned?: string[]; hidden?: string[] } = {},
): Promise<ProductCard[]> {
  const platform = sql`exists (select 1 from special_offers so where so.archived_at is null and so.status in ('scheduled', 'active')
      and so.starts_at <= now() and so.ends_at > now()
      and (exists (select 1 from special_offer_products sp where sp.offer_id = so.id and sp.product_id = p.id)
        or (so.category_id is not null and c.path <@ (select path from categories where id = so.category_id))))`;
  const seller = sql`exists (select 1 from promotion_products pp join promotions pr on pr.id = pp.promotion_id
        where pp.product_id = p.id and pr.status = 'approved' and pr.starts_at <= now() and pr.ends_at > now())`;
  const pinned = opts.pinned ?? [];
  const r = await listProducts(db, {
    point,
    where: [
      sql`(${platform} or ${seller}${pinned.length ? sql` or p.id = any(${idArray(pinned)})` : sql``})`,
      ...(opts.hidden?.length ? [sql`not (p.id = any(${idArray(opts.hidden)}))`] : []),
    ],
    relevance: sql`(${pinned.length ? sql`coalesce(1000 - array_position(${idArray(pinned)}, p.id), 0) * 10000 +` : sql``} (case when ${platform} then 100 else 0 end) + p.sold_count)`,
    limit,
  });
  return r.items;
}

/** Verified shops with good ratings (4.0+ from 5+ reviews), best first. */
export async function trustedSellers(
  db: Db,
  point: Point | null | undefined,
  limit = 8,
  /** Shops picked by hand in the homepage manager (seller ids, in order). Empty → the rating rule below. */
  sellerIds: string[] = [],
): Promise<StoreCard[]> {
  const pt = geoPoint(point);
  const rows = await db.execute<StoreRow>(sql`
    select ${storeColumns},
      (select coalesce(json_agg(json_build_object('key', x.storage_key, 'alt', x.alt)), '[]'::json) from (
        select m.storage_key, m.alt from products p
        join lateral (select storage_key, alt from media where owner_type = 'product' and owner_id = p.id and status = 'ready' order by sort limit 1) m on true
        where p.store_id = s.id and p.status = 'active' and p.deleted_at is null
        order by p.sold_count desc limit 3) x) as previews,
      (select count(*)::int from products p where p.store_id = s.id and p.status = 'active' and p.deleted_at is null) as product_count,
      case when ${pt} is null then null else ST_Distance(s.location, ${pt}) end as distance_m
    from stores s join sellers se on se.id = s.seller_id
    where s.deleted_at is null and se.status = 'active'
      and ${sellerIds.length ? sql`se.id = any(${idArray(sellerIds)})` : sql`s.rating_avg >= 4.0 and s.rating_count >= 5`}
      and ${deliversTo(pt, point)}
    order by ${sellerIds.length ? sql`array_position(${idArray(sellerIds)}, se.id),` : sql``} s.rating_avg desc, s.rating_count desc
    limit ${limit}`);
  return rows.rows.map(toStoreCard).filter((s) => s.productCount > 0);
}

const CONDITION_LABEL: Record<string, string> = {
  like_new: "Second hand · Like new",
  good: "Second hand · Good",
  fair: "Second hand · Fair",
  for_parts: "Second hand · For parts",
};

export async function compareProducts(
  db: Db,
  ids: string[],
  point?: Point | null,
): Promise<{ items: CompareItem[]; sameCategory: boolean }> {
  const pt = geoPoint(point);
  const rows = await db.execute<{
    id: string;
    slug: string;
    title: string;
    brand: string | null;
    attrs: Record<string, string | number | boolean>;
    highlights: string[];
    country_of_origin: string;
    rating_avg: string;
    rating_count: number;
    condition: string | null;
    category_name: string;
    category_path: string;
    return_window_days: number;
    store_id: string;
    store_name: string;
    store_slug: string;
    locality: string;
    store_rating: string;
    is_platform_owned: boolean;
    prep_minutes: number;
    delivery_fee_paise: string;
    free_delivery_above_paise: string | null;
    made_to_order_days: number | null;
    distance_m: number | null;
    deliverable: boolean;
    variant_id: string | null;
    price_paise: string | null;
    mrp_paise: string | null;
    in_stock: boolean;
    image_key: string | null;
    image_alt: string | null;
    image_blurhash: string | null;
  }>(sql`
    select p.id, p.slug, p.title, p.brand, p.attrs, p.highlights, p.country_of_origin, p.rating_avg, p.rating_count, p.condition, p.made_to_order_days,
      c.name as category_name, c.path::text as category_path, c.return_window_days,
      s.id as store_id, s.name as store_name, s.slug as store_slug, s.locality, s.rating_avg as store_rating, se.is_platform_owned,
      s.prep_minutes, s.delivery_fee_paise, s.free_delivery_above_paise,
      case when ${pt} is null then null else ST_Distance(s.location, ${pt}) end as distance_m,
      ${deliversTo(pt, point)} as deliverable,
      v.id as variant_id, v.price_paise, v.mrp_paise,
      exists (select 1 from product_variants pv join inventory i on i.variant_id = pv.id
        where pv.product_id = p.id and pv.is_active and pv.deleted_at is null and i.on_hand - i.reserved > 0) as in_stock,
      m.storage_key as image_key, m.alt as image_alt, m.blurhash as image_blurhash
    from products p
    join categories c on c.id = p.category_id
    join stores s on s.id = p.store_id
    join sellers se on se.id = s.seller_id
    left join lateral (select id, price_paise, mrp_paise from product_variants
      where product_id = p.id and is_active and deleted_at is null order by price_paise asc limit 1) v on true
    left join lateral (select storage_key, alt, blurhash from media where owner_type = 'product' and owner_id = p.id and status = 'ready' order by sort limit 1) m on true
    where p.id = any(${idArray(ids)}) and p.status = 'active' and p.deleted_at is null and se.status = 'active' and s.deleted_at is null`);
  const byId = new Map(rows.rows.map((r) => [r.id, r]));
  // The fee checkout will charge at this point (admin rules, phase1plan.md 9.7), resolved once for every shop.
  const feeRules = await resolveDeliveryFeeRules(db, [...new Set(rows.rows.map((r) => r.store_id))], point ?? null);
  const items: CompareItem[] = ids.flatMap((id) => {
    const r = byId.get(id);
    if (!r || !r.variant_id) return [];
    const price = Number(r.price_paise);
    const mrp = Number(r.mrp_paise);
    const eta = deliveryEstimate({
      prepMinutes: r.prep_minutes,
      distanceM: r.distance_m,
      madeToOrderDays: r.made_to_order_days,
    });
    const fee = effectiveFee(feeRules.get(r.store_id), {
      feePaise: Number(r.delivery_fee_paise),
      freeAbovePaise: r.free_delivery_above_paise == null ? null : Number(r.free_delivery_above_paise),
    });
    return [
      {
        id: r.id,
        slug: r.slug,
        title: r.title,
        brand: r.brand,
        image: r.image_key
          ? { key: r.image_key, alt: r.image_alt || r.title, blurhash: r.image_blurhash }
          : null,
        category: { name: r.category_name, path: r.category_path },
        pricePaise: price,
        mrpPaise: mrp,
        discountPercent: discountPercent(mrp, price),
        ratingAvg: Number(r.rating_avg),
        ratingCount: r.rating_count,
        inStock: r.in_stock,
        defaultVariantId: r.variant_id,
        store: {
          name: r.store_name,
          slug: r.store_slug,
          locality: r.locality,
          isPlatformOwned: r.is_platform_owned,
          ratingAvg: Number(r.store_rating),
        },
        condition: r.condition ? (CONDITION_LABEL[r.condition] ?? "Second hand") : "New",
        countryOfOrigin: r.country_of_origin,
        returnWindowDays: r.return_window_days,
        delivery: {
          deliverable: r.deliverable,
          etaText: r.deliverable ? eta.long : "Doesn't deliver to your area yet",
          feePaise: fee.feePaise,
        },
        attrs: Object.fromEntries(
          Object.entries(r.attrs ?? {}).map(([k, v]) => [
            k,
            typeof v === "boolean" ? (v ? "Yes" : "No") : String(v),
          ]),
        ),
        highlights: r.highlights ?? [],
      },
    ];
  });
  const sameCategory = new Set(items.map((i) => i.category.path)).size <= 1;
  return { items, sameCategory };
}

export const brands = os.catalog.brands.handler(async ({ input, context: { db } }) => {
  const like = `%${input.q}%`;
  const r = await db.execute<{ id: string; name: string; slug: string; n: number }>(sql`
    select b.id, b.name, b.slug,
      (select count(*)::int from products p where p.brand_id = b.id and p.status = 'active' and p.deleted_at is null) as n
    from brands b
    where (${input.q} = '' or b.name ilike ${like})
    order by n desc, b.name limit 50`);
  return r.rows.map((b) => ({ id: b.id, name: b.name, slug: b.slug, productCount: b.n }));
});

export const compare = os.catalog.compare.handler(async ({ input, context: { db } }) =>
  compareProducts(db, [...new Set(input.ids)], input.point),
);
