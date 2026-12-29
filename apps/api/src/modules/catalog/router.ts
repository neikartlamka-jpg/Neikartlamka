import { bestPromotion, deliveryEstimate } from "@toumun/domain";
import { sql, type SQL } from "drizzle-orm";
import type { CategoryNode } from "@toumun/contracts";
import { deliversTo } from "../../lib/delivery-area";
import { applyDisplayFees } from "../../lib/delivery-fees";
import { decodeCursor, encodeCursor, geoPoint, hrefFromPath, pathFromSlugs } from "../../lib/sql";
import { notFound, os } from "../../orpc";
import { loadPromotions } from "../checkout/price";
import { brands, compare } from "./discovery";
import {
  categoryTree,
  listingFacets,
  listProducts,
  storeColumns,
  storeColumnsPrefixed,
  storesNear,
  toStoreCard,
  unprefixStore,
  type StoreRow,
} from "./repo";
import { reviewPhotos } from "../account/review-photos";
import { home } from "./home";
import { searchSql, searchTerms } from "./search-terms";

type ProductRow = {
  rating_avg: string;
  rating_count: number;
  distance_m: number | null;
  id: string;
  slug: string;
  title: string;
  brand: string | null;
  brand_slug: string | null;
  description: string;
  highlights: string[];
  category_id: string;
  store_id: string;
  category_name: string;
  category_path: string;
  return_window_days: number;
  sold_count: number;
  country_of_origin: string;
  hsn_code: string | null;
  gst_rate_bps: number;
  legal: Record<string, string> | null;
  attrs: Record<string, string | number | boolean>;
  line1: string;
  city: string;
  pincode: string;
  phone: string;
  legal_name: string;
  gstin: string | null;
  msme_no: string | null;
  deliverable: boolean;
  condition: "like_new" | "good" | "fair" | "for_parts" | null;
  condition_note: string | null;
  price_when_new_paise: string | null;
  has_bill_and_box: boolean;
  used_age: string | null;
  warranty_left: string | null;
  made_to_order_days: number | null;
};

type StoreDetailRow = StoreRow & {
  story: string | null;
  line1: string;
  city: string;
  pincode: string;
  phone: string;
  opening_hours: Record<string, [string, string] | null> | null;
  legal_name: string;
  gstin: string | null;
};

function findNode(tree: CategoryNode[], path: string): CategoryNode | null {
  for (const node of tree) {
    if (node.path === path) return node;
    const hit = findNode(node.children, path);
    if (hit) return hit;
  }
  return null;
}

function breadcrumbsFor(tree: CategoryNode[], path: string) {
  const parts = path.split(".");
  return parts
    .map((_, i) => findNode(tree, parts.slice(0, i + 1).join(".")))
    .filter((n): n is CategoryNode => n !== null)
    .map((n) => ({ name: n.name, href: n.href }));
}

/** Plain delivery promise from prep time and the shop's cut-off (orders after 5 pm go tomorrow). */
const etaText = (prepMinutes: number, distanceM: number | null, madeToOrderDays: number | null = null) =>
  deliveryEstimate({ prepMinutes, distanceM, madeToOrderDays }).long;

const categories = os.catalog.categories.handler(async ({ context: { db } }) => categoryTree(db));

const category = os.catalog.category.handler(async ({ input, context: { db } }) => {
  const path = pathFromSlugs(input.path);
  const tree = await categoryTree(db);
  const node = findNode(tree, path);
  if (!node) throw notFound("Category");
  const where = [sql`p.category_id in (select id from categories where path <@ ${path}::ltree)`];
  const offset = decodeCursor(input.cursor);
  const [page, facets] = await Promise.all([
    listProducts(db, {
      point: input.point,
      where,
      filters: input.filters,
      sort: input.sort,
      limit: input.limit,
      offset,
    }),
    listingFacets(db, { point: input.point, where, filters: input.filters }),
  ]);
  return {
    category: { name: node.name, path: node.path, href: node.href },
    breadcrumbs: breadcrumbsFor(tree, path),
    children: node.children,
    facets,
    page: {
      items: page.items,
      total: page.total,
      nextCursor:
        offset + page.items.length < page.total ? encodeCursor(offset + page.items.length) : null,
    },
  };
});

const search = os.catalog.search.handler(async ({ input, context: { db } }) => {
  const q = input.q?.trim() ?? "";
  // Every word must match (title, brand, description or section names, with plurals and synonyms, so
  // "mobile" finds smartphones). If nothing matches, try typo-tolerant title matching, then any one word.
  const built = q ? searchSql(q) : null;
  const offset = decodeCursor(input.cursor);
  const run = (match: SQL, limit = input.limit, at = offset) =>
    listProducts(db, {
      point: input.point,
      where: [match],
      relevance: built?.relevance,
      filters: input.filters,
      sort: input.sort,
      limit,
      offset: at,
    });
  const tiers = built?.tiers ?? [sql`true`];
  let match = tiers[0]!;
  let page = await run(match);
  for (const next of tiers.slice(1)) {
    if (page.total > 0) break;
    // Page 2+ of a search that works can be past the end; only widen when the tier matched nothing at all.
    if (offset > 0 && (await run(match, 1, 0)).total > 0) break;
    match = next;
    page = await run(match);
  }
  const facets = await listingFacets(db, { point: input.point, where: [match], filters: input.filters });
  let didYouMean: string | null = null;
  if (page.total === 0 && q) {
    const guess = await db.execute<{ title: string }>(sql`
      select title from products where status = 'active' and deleted_at is null and similarity(title, ${q}) > 0.1
      order by similarity(title, ${q}) desc limit 1`);
    didYouMean = guess.rows[0]?.title ?? null;
  }
  return {
    facets,
    didYouMean,
    page: {
      items: page.items,
      total: page.total,
      nextCursor:
        offset + page.items.length < page.total ? encodeCursor(offset + page.items.length) : null,
    },
  };
});

const suggest = os.catalog.suggest.handler(async ({ input, context: { db } }) => {
  const q = input.q.trim();
  const built = searchSql(q);
  if (!built) return { products: [], categories: [], stores: [] };
  // Section and shop names match on any spelling of any word ("mobile" → "Mobiles & accessories").
  const words = [...new Set(searchTerms(q).flat())].map((w) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  const anyName = (col: SQL) => sql.join(words.map((w) => sql`${col} ilike ${w}`), sql` or `);
  const [products, cats, stores] = await Promise.all([
    db.execute<{ title: string; slug: string }>(sql`
      select p.title, p.slug from products p
        join categories c on c.id = p.category_id
        join stores svc on svc.id = p.store_id and svc.deleted_at is null
      where p.status = 'active' and p.deleted_at is null and (${built.tiers[0]} or ${built.tiers[1]})
      order by ${built.relevance} desc, p.sold_count desc limit 6`),
    db.execute<{ name: string; path: string }>(sql`
      select name, path::text from categories where is_active and (${anyName(sql`name`)}) order by depth, name limit 3`),
    db.execute<{ name: string; slug: string }>(sql`
      select name, slug from stores where deleted_at is null and (${anyName(sql`name`)} or ${anyName(sql`owner_name`)}) limit 3`),
  ]);
  return {
    products: products.rows,
    categories: cats.rows.map((c) => ({ name: c.name, href: hrefFromPath(c.path) })),
    stores: stores.rows,
  };
});

const product = os.catalog.product.handler(async ({ input, context: { db } }) => {
  const pt = geoPoint(input.point);
  const rows = await db.execute<ProductRow>(sql`
    select p.*, (select b.slug from brands b where b.id = p.brand_id) as brand_slug, c.name as category_name, c.path::text as category_path, c.return_window_days,
      ${storeColumnsPrefixed}, s.line1, s.city, s.pincode, s.phone, s.delivery_radius_m,
      se.legal_name, se.gstin, se.msme_no,
      case when ${pt} is null then null else ST_Distance(s.location, ${pt}) end as distance_m,
      ${deliversTo(pt, input.point)} as deliverable
    from products p
    join categories c on c.id = p.category_id
    join stores s on s.id = p.store_id
    join sellers se on se.id = s.seller_id
    where p.slug = ${input.slug} and p.status = 'active' and p.deleted_at is null and se.status = 'active'
    limit 1`);
  const p = rows.rows[0];
  if (!p) throw notFound("Product");

  const [variants, images, reviews, breakdown, tree] = await Promise.all([
    db.execute<{
      id: string;
      options: Record<string, string>;
      price_paise: string;
      mrp_paise: string;
      available: number;
      lowest: string | null;
    }>(sql`
      select v.id, v.options, v.price_paise, v.mrp_paise, greatest(i.on_hand - i.reserved, 0)::int as available,
        (select min(price_paise) from price_history ph where ph.variant_id = v.id and ph.created_at > now() - interval '30 days') as lowest
      from product_variants v join inventory i on i.variant_id = v.id
      where v.product_id = ${p.id} and v.is_active and v.deleted_at is null
      order by v.sort`),
    db.execute<{ storage_key: string; alt: string; blurhash: string | null }>(sql`
      select storage_key, alt, blurhash from media where owner_type = 'product' and owner_id = ${p.id} and status = 'ready' order by sort`),
    db.execute<{
      id: string;
      author_name: string;
      rating: number;
      body: string;
      created_at: Date;
      seller_reply: string | null;
      verified: boolean;
      edited: boolean;
    }>(sql`
      select id, author_name, rating, body, created_at, seller_reply, order_item_id is not null as verified, edited_at is not null as edited from reviews
      where product_id = ${p.id} and status = 'published' order by created_at desc limit 10`),
    db.execute<{ rating: number; n: number }>(sql`
      select rating, count(*)::int as n from reviews where product_id = ${p.id} and status = 'published' group by rating`),
    categoryTree(db),
  ]);

  const reviewPhotoMap = await reviewPhotos(
    db,
    reviews.rows.map((r) => r.id),
    true,
  );

  // "Recommended": same category first, then the same top-level department, then what sells nearby.
  // "From this shop": the seller's other items. Both rank in-stock and nearby items first.
  const department = p.category_path.split(".")[0]!;
  const [related, fromStore] = await Promise.all([
    listProducts(db, {
      point: input.point,
      where: [sql`p.id <> ${p.id}`],
      relevance: sql`(case when p.category_id = ${p.category_id} then 2 when c.path <@ ${department}::ltree then 1 else 0 end)`,
      limit: 12,
    }),
    listProducts(db, {
      point: input.point,
      where: [sql`p.store_id = ${p.store_id}`, sql`p.id <> ${p.id}`],
      limit: 10,
    }),
  ]);

  // Option axes in a stable order, e.g. [{ name: "size", values: ["S","M","L"] }]
  const axes = new Map<string, string[]>();
  for (const v of variants.rows)
    for (const [k, val] of Object.entries(v.options)) {
      const list = axes.get(k) ?? [];
      if (!list.includes(val)) list.push(val);
      axes.set(k, list);
    }

  const now = new Date();
  const promos = await loadPromotions(db, [p.id]);
  const counts = [1, 2, 3, 4, 5].map((r) => breakdown.rows.find((b) => b.rating === r)?.n ?? 0);
  const store = toStoreCard(unprefixStore(p));
  await applyDisplayFees(db, input.point, [store]);
  const legal = Object.fromEntries(Object.entries(p.legal ?? {}).filter(([, v]) => !!v));

  return {
    id: p.id,
    slug: p.slug,
    title: p.title,
    brand: p.brand,
    brandSlug: p.brand_slug,
    description: p.description,
    highlights: p.highlights,
    images: images.rows.map((i) => ({
      key: i.storage_key,
      alt: i.alt || p.title,
      blurhash: i.blurhash,
    })),
    breadcrumbs: breadcrumbsFor(tree, p.category_path),
    category: {
      name: p.category_name,
      path: p.category_path,
      returnWindowDays: p.return_window_days,
    },
    ratingAvg: Number(p.rating_avg),
    ratingCount: p.rating_count,
    soldCount: p.sold_count,
    // Deprecated: products.is_sponsored is no longer shown. A product page is never a paid placement.
    isSponsored: false,
    countryOfOrigin: p.country_of_origin,
    hsnCode: p.hsn_code,
    gstRateBps: p.gst_rate_bps,
    legal,
    attrs: p.attrs,
    optionAxes: [...axes].map(([name, values]) => ({ name, values })),
    variants: variants.rows.map((v) => {
      const list = Number(v.price_paise);
      const offer = bestPromotion(list, promos.get(p.id) ?? [], now);
      const price = list - (offer?.unitDiscount ?? 0);
      return {
        id: v.id,
        options: v.options,
        pricePaise: price,
        mrpPaise: Number(v.mrp_paise),
        offer: offer
          ? {
              title: offer.promotion.title,
              unitPriceBeforePaise: list,
              endsAt: offer.promotion.endsAt.toISOString(),
            }
          : null,
        available: v.available,
        lowest30dPaise: Math.min(Number(v.lowest ?? v.price_paise), price),
      };
    }),
    store: {
      ...store,
      sellerLegalName: p.legal_name,
      gstin: p.gstin,
      msmeNo: p.msme_no,
      address: `${p.line1}, ${store.locality}, ${p.city} ${p.pincode}`,
      phone: p.phone,
    },
    delivery: {
      deliverable: p.deliverable,
      etaText: p.deliverable
        ? etaText(store.prepMinutes, store.distanceM, p.made_to_order_days)
        : "This shop doesn't deliver to your area yet",
      feePaise: store.deliveryFeePaise,
      freeAbovePaise: store.freeDeliveryAbovePaise,
      madeToOrderDays: p.made_to_order_days,
    },
    reviews: reviews.rows.map((r) => ({
      photos: (reviewPhotoMap.get(r.id) ?? []).map((ph) => ph.id),
      id: r.id,
      authorName: r.author_name,
      rating: r.rating,
      body: r.body,
      createdAt: new Date(r.created_at).toISOString(),
      sellerReply: r.seller_reply,
      verified: r.verified,
      edited: r.edited,
    })),
    ratingBreakdown: counts,
    related: related.items,
    fromStore: fromStore.items,
    secondHand: p.condition
      ? {
          condition: p.condition,
          conditionNote: p.condition_note,
          priceWhenNewPaise: p.price_when_new_paise == null ? null : Number(p.price_when_new_paise),
          hasBillAndBox: p.has_bill_and_box,
          usedAge: p.used_age,
          warrantyLeft: p.warranty_left,
        }
      : null,
  };
});

const store = os.catalog.store.handler(async ({ input, context: { db } }) => {
  const pt = geoPoint(input.point);
  const rows = await db.execute<StoreDetailRow>(sql`
    select ${storeColumns}, s.story, s.line1, s.city, s.pincode, s.phone, s.opening_hours, se.legal_name, se.gstin,
      case when ${pt} is null then null else ST_Distance(s.location, ${pt}) end as distance_m
    from stores s join sellers se on se.id = s.seller_id
    where s.slug = ${input.slug} and s.deleted_at is null and se.status = 'active' limit 1`);
  const s = rows.rows[0];
  if (!s) throw notFound("Shop");
  const offset = decodeCursor(input.cursor);
  const [page, all, cats] = await Promise.all([
    listProducts(db, { where: [sql`p.store_id = ${s.id}`], limit: 24, offset, sort: "relevance" }),
    listProducts(db, {
      point: input.point,
      where: [sql`p.store_id = ${s.id}`],
      limit: 200,
      sort: "relevance",
    }),
    db.execute<{ id: string; name: string; slug: string; sort: number }>(sql`
      select p.id, c.name, c.slug, c.sort from products p join categories c on c.id = p.category_id
      where p.store_id = ${s.id} and p.status = 'active' and p.deleted_at is null`),
  ]);
  const catOf = new Map(cats.rows.map((r) => [r.id, r]));
  const sectionMap = new Map<
    string,
    { name: string; slug: string; sort: number; items: typeof all.items }
  >();
  for (const item of all.items) {
    const c = catOf.get(item.id);
    if (!c) continue;
    const sec = sectionMap.get(c.slug) ?? { name: c.name, slug: c.slug, sort: c.sort, items: [] };
    sec.items.push(item);
    sectionMap.set(c.slug, sec);
  }
  const sections = [...sectionMap.values()]
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
    .map(({ name, slug, items }) => ({ name, slug, items }));
  const card = toStoreCard(s);
  await applyDisplayFees(db, input.point, [card]);
  return {
    store: {
      ...card,
      story: s.story,
      address: `${s.line1}, ${card.locality}, ${s.city} ${s.pincode}`,
      phone: s.phone,
      sellerLegalName: s.legal_name,
      gstin: s.gstin,
      hours: s.opening_hours,
    },
    page: {
      items: page.items,
      total: page.total,
      nextCursor:
        offset + page.items.length < page.total ? encodeCursor(offset + page.items.length) : null,
    },
    sections,
  };
});

const stores = os.catalog.stores.handler(async ({ input, context: { db } }) =>
  applyDisplayFees(db, input.point, await storesNear(db, input.point, 50)),
);

export const catalogRouter = {
  home,
  categories,
  category,
  search,
  suggest,
  product,
  store,
  stores,
  brands,
  compare,
};
