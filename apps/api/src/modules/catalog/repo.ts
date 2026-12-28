import {
  deliveryEstimate,
  istMinutesOfDay,
  promotionUnitDiscount,
  RIDER_HOURS,
} from "@toumun/domain";
/**
 * Catalogue reads. Hand-written SQL (via Drizzle's `sql`) because every listing joins
 * PostGIS serviceability, the cheapest variant, stock and the first image in one round trip.
 */
import { sql, type SQL } from "drizzle-orm";
import type { CategoryNode, ProductCard, SortOption, StoreCard } from "@toumun/contracts";
import { discountPercent } from "@toumun/utils/money";
import type { Db } from "../../db";
import { deliversTo } from "../../lib/delivery-area";
import { storesDeliveringTo } from "../../lib/serviceability";
import { geoPoint, hrefFromPath, type Point } from "../../lib/sql";

export interface ListingFilters {
  minPrice?: number;
  maxPrice?: number;
  storeSlugs?: string[];
  minRating?: number;
  origin?: string[];
  inStock?: boolean;
  brands?: string[];
  condition?: "new" | "second_hand";
  deliveryToday?: boolean;
}

/**
 * "Delivery today": in stock (not made to order) at an open shop whose estimate still lands before riders stop
 * (the same sum as deliveryEstimate in @toumun/domain, so the filter and the card never disagree).
 */
function deliveryTodaySql(now = new Date()): SQL {
  const nowMin = istMinutesOfDay(now);
  if (nowMin < RIDER_HOURS.startMin) return sql`(vc.in_stock and svc.is_open and p.made_to_order_days is null)`;
  return sql`(vc.in_stock and svc.is_open and p.made_to_order_days is null and ${nowMin} + ceil((svc.prep_minutes + 8 + coalesce(svc.distance_m, 3000) / 1000.0 * 4) / 5.0) * 5 + 10 <= ${RIDER_HOURS.endMin})`;
}

/** A product is second hand when its category (or the category's parent) is a second-hand one. */
export const isSecondHandSql = sql`(c.is_second_hand or exists (select 1 from categories pc where pc.id = c.parent_id and pc.is_second_hand))`;

/**
 * Stores that deliver to the point (or every active store when no point is given). `cachedIds` is the
 * geohash-6 serviceability cache's answer (lib/serviceability.ts); distance is still measured from the exact point.
 */
function serviceableStores(point?: Point | null, cachedIds?: string[] | null): SQL {
  const pt = geoPoint(point);
  const area = cachedIds
    ? sql`s.id = any(${`{${cachedIds.join(",")}}`}::uuid[])`
    : deliversTo(pt, point);
  return sql`
    select s.id, s.slug, s.name, s.locality, se.is_platform_owned, s.prep_minutes, s.is_open,
      case when ${pt} is null then null else ST_Distance(s.location, ${pt}) end as distance_m
    from stores s
    join sellers se on se.id = s.seller_id
    where s.deleted_at is null and se.status = 'active'
      and ${area}`;
}

function filterSql(f: ListingFilters | undefined): SQL[] {
  if (!f) return [];
  const where: SQL[] = [];
  if (f.minPrice != null) where.push(sql`v.price_paise >= ${f.minPrice}`);
  if (f.maxPrice != null) where.push(sql`v.price_paise <= ${f.maxPrice}`);
  if (f.storeSlugs?.length) where.push(sql`svc.slug in ${f.storeSlugs}`);
  if (f.minRating != null) where.push(sql`p.rating_avg >= ${f.minRating}`);
  if (f.origin?.length) where.push(sql`p.country_of_origin in ${f.origin}`);
  if (f.inStock) where.push(sql`vc.in_stock`);
  if (f.brands?.length)
    where.push(sql`p.brand_id in (select id from brands where slug in ${f.brands})`);
  if (f.condition === "new") where.push(sql`not ${isSecondHandSql}`);
  if (f.condition === "second_hand") where.push(sql`${isSecondHandSql}`);
  if (f.deliveryToday) where.push(deliveryTodaySql());
  return where;
}

function orderSql(sort: SortOption, relevance?: SQL): SQL {
  switch (sort) {
    case "price_asc":
      return sql`v.price_paise asc, p.id`;
    case "price_desc":
      return sql`v.price_paise desc, p.id`;
    case "rating":
      return sql`p.rating_avg desc, p.rating_count desc, p.id`;
    case "newest":
      return sql`p.created_at desc, p.id`;
    case "nearest":
      return sql`svc.distance_m asc nulls last, p.id`;
    case "popular":
      // Units sold, then how many people rated it.
      return sql`p.sold_count desc, p.rating_count desc, vc.in_stock desc, p.id`;
    default:
      // Published ranking parameters (legal page "How we rank products"): match, distance, stock, rating.
      return relevance
        ? sql`${relevance} desc, vc.in_stock desc, svc.distance_m asc nulls last, p.rating_avg desc, p.id`
        : sql`vc.in_stock desc, svc.distance_m asc nulls last, p.sold_count desc, p.rating_avg desc, p.id`;
  }
}

const listingFrom = (point?: Point | null, cachedIds?: string[] | null) => sql`
  from products p
  join (${serviceableStores(point, cachedIds)}) svc on svc.id = p.store_id
  join lateral (
    select id, price_paise, mrp_paise from product_variants
    where product_id = p.id and is_active and deleted_at is null
    order by price_paise asc limit 1
  ) v on true
  join lateral (
    select count(*)::int as cnt, coalesce(bool_or(i.on_hand - i.reserved > 0), false) as in_stock
    from product_variants pv join inventory i on i.variant_id = pv.id
    where pv.product_id = p.id and pv.is_active and pv.deleted_at is null
  ) vc on true`;

type CardRow = {
  id: string;
  slug: string;
  title: string;
  rating_avg: string;
  rating_count: number;
  store_name: string;
  store_slug: string;
  locality: string;
  is_platform_owned: boolean;
  distance_m: number | null;
  default_variant_id: string;
  price_paise: string;
  mrp_paise: string;
  variant_count: number;
  in_stock: boolean;
  image_key: string | null;
  image_alt: string | null;
  image_blurhash: string | null;
  is_second_hand: boolean;
  category_path?: string;
  promo_title: string | null;
  promo_kind: "percent" | "flat" | null;
  promo_value: number | null;
  promo_ends_at: Date | null;
  promo_max_paise?: string | null;
  total?: number;
};

const toCard = (r: CardRow): ProductCard => {
  const listPrice = Number(r.price_paise);
  const off =
    r.promo_kind && r.promo_value != null
      ? promotionUnitDiscount(listPrice, {
          kind: r.promo_kind,
          value: r.promo_value,
          maxDiscountPaise: r.promo_max_paise == null ? null : Number(r.promo_max_paise),
        })
      : 0;
  const price = listPrice - off;
  const mrp = Number(r.mrp_paise);
  return {
    id: r.id,
    slug: r.slug,
    title: r.title,
    image: r.image_key
      ? { key: r.image_key, alt: r.image_alt || r.title, blurhash: r.image_blurhash }
      : null,
    pricePaise: price,
    mrpPaise: mrp,
    discountPercent: discountPercent(mrp, price),
    offer:
      off > 0 && r.promo_title && r.promo_ends_at
        ? {
            title: r.promo_title,
            unitPriceBeforePaise: listPrice,
            endsAt: new Date(r.promo_ends_at).toISOString(),
          }
        : null,
    ratingAvg: Number(r.rating_avg),
    ratingCount: r.rating_count,
    store: {
      name: r.store_name,
      slug: r.store_slug,
      locality: r.locality,
      isPlatformOwned: r.is_platform_owned,
    },
    // Only a paid advert (catalog/home.ts, with its adId) is ever labelled "Sponsored"; a plain listing never is.
    isSponsored: false,
    inStock: r.in_stock,
    variantCount: r.variant_count,
    defaultVariantId: r.default_variant_id,
    distanceM: r.distance_m == null ? null : Math.round(r.distance_m),
    isSecondHand: r.is_second_hand,
    ...(r.category_path ? { categoryPath: r.category_path } : {}),
  };
};

export async function listProducts(
  db: Db,
  opts: {
    point?: Point | null;
    where?: SQL[];
    filters?: ListingFilters;
    sort?: SortOption;
    relevance?: SQL;
    limit: number;
    offset?: number;
  },
): Promise<{ items: ProductCard[]; total: number }> {
  const where = [
    sql`p.status = 'active'`,
    sql`p.deleted_at is null`,
    ...(opts.where ?? []),
    ...filterSql(opts.filters),
  ];
  const result = await db.execute<CardRow>(sql`
    select p.id, p.slug, p.title, p.rating_avg, p.rating_count,
      svc.name as store_name, svc.slug as store_slug, svc.locality, svc.is_platform_owned, svc.distance_m,
      v.id as default_variant_id, v.price_paise, v.mrp_paise, vc.cnt as variant_count, vc.in_stock,
      m.storage_key as image_key, m.alt as image_alt, m.blurhash as image_blurhash, ${isSecondHandSql} as is_second_hand, c.path::text as category_path,
      promo.title as promo_title, promo.kind as promo_kind, promo.value as promo_value, promo.ends_at as promo_ends_at, promo.max_paise as promo_max_paise,
      count(*) over()::int as total
    ${listingFrom(opts.point, await storesDeliveringTo(db, opts.point))}
    join categories c on c.id = p.category_id
    left join lateral (
      select storage_key, alt, blurhash from media
      where owner_type = 'product' and owner_id = p.id and status = 'ready'
      order by sort limit 1
    ) m on true
    left join lateral (
      -- The live offer that saves most on the cheapest variant (same rule as checkout, checkout/price.ts
      -- loadPromotions): the shop's approved offers and NEIKart's special offers on the product or its category.
      select o.title, o.kind, o.value, o.ends_at, o.max_paise from (
        select pr.title, pr.kind, pr.value, pr.ends_at, null::bigint as max_paise from promotion_products pp
        join promotions pr on pr.id = pp.promotion_id and pr.store_id = p.store_id
        where pp.product_id = p.id and pr.status = 'approved' and pr.starts_at <= now() and pr.ends_at > now()
        union all
        select so.title, so.kind, so.value, so.ends_at, so.max_discount_paise from special_offers so
        where so.archived_at is null and so.status in ('scheduled', 'active') and so.starts_at <= now() and so.ends_at > now()
          and (exists (select 1 from special_offer_products sp where sp.offer_id = so.id and sp.product_id = p.id)
            or (so.category_id is not null and c.path <@ (select path from categories where id = so.category_id)))
      ) o
      order by least(case when o.kind = 'percent' then v.price_paise * o.value / 10000 else o.value end, coalesce(o.max_paise, 9223372036854775807)) desc
      limit 1
    ) promo on true
    where ${sql.join(where, sql` and `)}
    order by ${orderSql(opts.sort ?? "relevance", opts.relevance)}
    limit ${opts.limit} offset ${opts.offset ?? 0}`);
  return { items: result.rows.map(toCard), total: result.rows[0]?.total ?? 0 };
}

/**
 * Facet counts for a listing. Each facet is counted with every *other* active filter applied
 * (so ticking one brand still shows the other brands' counts), like big marketplaces do.
 */
export async function listingFacets(
  db: Db,
  opts: { point?: Point | null; where?: SQL[]; filters?: ListingFilters },
) {
  const base = [sql`p.status = 'active'`, sql`p.deleted_at is null`, ...(opts.where ?? [])];
  const f = opts.filters ?? {};
  const whereWithout = (...drop: (keyof ListingFilters)[]) => {
    const kept = Object.fromEntries(
      Object.entries(f).filter(([k]) => !drop.includes(k as keyof ListingFilters)),
    ) as ListingFilters;
    return sql.join([...base, ...filterSql(kept)], sql` and `);
  };
  const from = sql`${listingFrom(opts.point, await storesDeliveringTo(db, opts.point))} join categories c on c.id = p.category_id`;
  const [stores, brands, origins, price, avail] = await Promise.all([
    db.execute<{ slug: string; name: string; count: number }>(sql`
      select svc.slug, svc.name, count(*)::int as count ${from} where ${whereWithout("storeSlugs")}
      group by svc.slug, svc.name order by count desc, svc.name limit 20`),
    db.execute<{ slug: string; name: string; count: number }>(sql`
      select b.slug, b.name, count(*)::int as count ${from} join brands b on b.id = p.brand_id where ${whereWithout("brands")}
      group by b.slug, b.name order by count desc, b.name limit 30`),
    db.execute<{ value: string; count: number }>(sql`
      select p.country_of_origin as value, count(*)::int as count ${from} where ${whereWithout("origin")}
      group by p.country_of_origin order by count desc`),
    db.execute<{ min: string | null; max: string | null }>(sql`
      select min(v.price_paise) as min, max(v.price_paise) as max ${from} where ${whereWithout("minPrice", "maxPrice")}`),
    db.execute<{ in_stock: number; used: number; total: number }>(sql`
      select count(*) filter (where vc.in_stock)::int as in_stock, count(*) filter (where ${isSecondHandSql})::int as used, count(*)::int as total
      ${from} where ${whereWithout("inStock", "condition")}`),
  ]);
  const a = avail.rows[0] ?? { in_stock: 0, used: 0, total: 0 };
  return {
    stores: stores.rows,
    brands: brands.rows,
    origins: origins.rows,
    price: { min: Number(price.rows[0]?.min ?? 0), max: Number(price.rows[0]?.max ?? 0) },
    availability: { inStock: a.in_stock, newCount: a.total - a.used, secondHandCount: a.used },
  };
}

type StoreRow = {
  id: string;
  slug: string;
  name: string;
  owner_name: string;
  tagline: string | null;
  locality: string;
  since_year: number | null;
  rating_avg: string;
  rating_count: number;
  distance_m: number | null;
  delivery_fee_paise: string;
  free_delivery_above_paise: string | null;
  prep_minutes: number;
  is_open: boolean;
  cover_photo_key: string | null;
  logo_key?: string | null;
  previews?: { key: string; alt: string }[];
  product_count?: number;
  is_platform_owned: boolean;
  whatsapp_phone: string | null;
};

export const storeColumns = sql`s.id, s.slug, s.name, s.owner_name, s.tagline, s.locality, s.since_year, s.rating_avg, s.rating_count,
  s.delivery_fee_paise, s.free_delivery_above_paise, s.prep_minutes, s.is_open, s.cover_photo_key, s.logo_key, s.whatsapp_phone, se.is_platform_owned`;

export type { StoreRow };

/** Store columns prefixed with st_, for queries that also select product columns. */
export const storeColumnsPrefixed = sql`s.id as st_id, s.slug as st_slug, s.name as st_name, s.owner_name as st_owner_name,
  s.tagline as st_tagline, s.locality as st_locality, s.since_year as st_since_year, s.rating_avg as st_rating_avg,
  s.rating_count as st_rating_count, s.delivery_fee_paise as st_delivery_fee_paise,
  s.free_delivery_above_paise as st_free_delivery_above_paise, s.prep_minutes as st_prep_minutes,
  s.is_open as st_is_open, s.cover_photo_key as st_cover_photo_key, s.logo_key as st_logo_key, s.whatsapp_phone as st_whatsapp_phone,
  se.is_platform_owned as st_is_platform_owned`;

export function unprefixStore(row: Record<string, unknown>): StoreRow {
  const out: Record<string, unknown> = { distance_m: row["distance_m"] ?? null };
  for (const [k, v] of Object.entries(row)) if (k.startsWith("st_")) out[k.slice(3)] = v;
  return out as StoreRow;
}

export const toStoreCard = (r: StoreRow): StoreCard => ({
  id: r.id,
  slug: r.slug,
  name: r.name,
  ownerName: r.owner_name,
  tagline: r.tagline,
  locality: r.locality,
  sinceYear: r.since_year,
  ratingAvg: Number(r.rating_avg),
  ratingCount: r.rating_count,
  distanceM: r.distance_m == null ? null : Math.round(r.distance_m),
  deliveryFeePaise: Number(r.delivery_fee_paise),
  freeDeliveryAbovePaise:
    r.free_delivery_above_paise == null ? null : Number(r.free_delivery_above_paise),
  prepMinutes: r.prep_minutes,
  isOpen: r.is_open,
  coverImage: r.cover_photo_key ? { key: r.cover_photo_key, alt: `${r.name} shop front` } : null,
  logoImage: r.logo_key ? { key: r.logo_key, alt: `${r.name} logo` } : null,
  previews: r.previews ?? [],
  productCount: r.product_count ?? 0,
  etaShort: deliveryEstimate({ prepMinutes: r.prep_minutes, distanceM: r.distance_m }).short,
  isPlatformOwned: r.is_platform_owned,
  whatsappPhone: r.whatsapp_phone,
});

/** Three best-selling product photos and the active product count for each shop row. */
const storeExtras = sql`
  (select coalesce(json_agg(json_build_object('key', x.storage_key, 'alt', x.alt)), '[]'::json) from (
    select m.storage_key, m.alt from products p
    join lateral (select storage_key, alt from media where owner_type = 'product' and owner_id = p.id and status = 'ready' order by sort limit 1) m on true
    where p.store_id = s.id and p.status = 'active' and p.deleted_at is null
    order by p.sold_count desc limit 3) x) as previews,
  (select count(*)::int from products p where p.store_id = s.id and p.status = 'active' and p.deleted_at is null) as product_count`;

/** Shops that deliver to the point, nearest first. */
export async function storesNear(db: Db, point?: Point | null, limit = 12): Promise<StoreCard[]> {
  const pt = geoPoint(point);
  const rows = await db.execute<StoreRow>(sql`
    select ${storeColumns}, ${storeExtras},
      case when ${pt} is null then null else ST_Distance(s.location, ${pt}) end as distance_m
    from stores s join sellers se on se.id = s.seller_id
    where s.deleted_at is null and se.status = 'active'
      and ${deliversTo(pt, point)}
    order by distance_m asc nulls last, s.rating_avg desc
    limit ${limit}`);
  return rows.rows.map(toStoreCard);
}

export async function categoryTree(db: Db): Promise<CategoryNode[]> {
  const rows = await db.execute<{
    id: string;
    parent_id: string | null;
    slug: string;
    name: string;
    path: string;
    image_key: string | null;
  }>(sql`
    select id, parent_id, slug, name, path::text as path, image_key from categories where is_active order by depth, sort, name`);
  const byId = new Map<string, CategoryNode>();
  const roots: CategoryNode[] = [];
  for (const r of rows.rows) {
    const node: CategoryNode = {
      id: r.id,
      slug: r.slug,
      name: r.name,
      path: r.path,
      href: hrefFromPath(r.path),
      image: r.image_key ? { key: r.image_key, alt: r.name } : null,
      children: [],
    };
    byId.set(r.id, node);
    if (r.parent_id) byId.get(r.parent_id)?.children.push(node);
    else roots.push(node);
  }
  return roots;
}
