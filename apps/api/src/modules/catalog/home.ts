/**
 * The home page data (phase1plan.md Home, phase2plan.md 4.10). Which blocks show, in what order and with what in
 * them comes from the homepage manager (home-layout.ts); with nothing changed it is the approved home page.
 * Only switched-on blocks are computed. Paid placements (admin Advertisements) are added here and always carry
 * isSponsored + their ad id, so every client shows the "Sponsored" label.
 */
import { sql, type SQL } from "drizzle-orm";
import { deliveryEstimate } from "@toumun/domain";
import { HOME_BANNERS_MAX, type HomeBanner, type HomeLayoutBlock, type ProductCard, type StoreCard } from "@toumun/contracts";
import type { Db } from "../../db";
import { applyDisplayFees } from "../../lib/delivery-fees";
import type { Point } from "../../lib/sql";
import { os } from "../../orpc";
import { bestSelling, featuredProducts, specialOffers, trustedSellers } from "./discovery";
import { overlayDraft, publishedSections, readDraft, verifyPreview, type HomeSectionRow } from "./home-layout";
import { categoryTree, listProducts, storesNear } from "./repo";

const idArray = (ids: string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`;
const formatRs = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN")}`;
const etaText = (prepMinutes: number, distanceM: number | null) => deliveryEstimate({ prepMinutes, distanceM }).long;

/** Product blocks and the `sections` key older app builds know them by. */
const SECTION_KEY: Partial<Record<string, { key: string; title: string; href: string }>> = {
  recommended: { key: "popular", title: "Popular near you", href: "/search" },
  made_in_lamka: { key: "local", title: "Made in Lamka", href: "/c/local" },
  featured_products: { key: "featured", title: "Featured", href: "/search?sort=rating" },
  best_selling: { key: "best_selling", title: "Best sellers", href: "/search?sort=relevance" },
  special_offers: { key: "offers", title: "Special offers", href: "/search" },
};

/** Products by id in that order, as this customer can buy them (hidden, unavailable or undeliverable ones drop out). */
async function cardsByIds(db: Db, point: Point | null | undefined, ids: string[]): Promise<ProductCard[]> {
  if (!ids.length) return [];
  const r = await listProducts(db, {
    point,
    where: [sql`p.id = any(${idArray(ids)})`],
    relevance: sql`(-array_position(${idArray(ids)}, p.id))`,
    limit: ids.length,
  });
  return r.items;
}

/** Pinned items first, then the automatic ones without hidden or repeated items, up to the limit. */
function merge(pinned: ProductCard[], auto: ProductCard[], hidden: string[], limit: number): ProductCard[] {
  const seen = new Set([...hidden, ...pinned.map((p) => p.id)]);
  return [...pinned, ...auto.filter((p) => !seen.has(p.id))].slice(0, limit);
}

const limitOf = (s: HomeSectionRow, fallback: number) => {
  const n = s.config.limit;
  return typeof n === "number" && n >= 4 && n <= 24 ? n : fallback;
};

type LiveAd = { id: string; kind: string; banner_id: string | null; product_id: string | null; seller_id: string | null; brand_id: string | null };

async function sectionProducts(db: Db, s: HomeSectionRow, point: Point | null | undefined): Promise<ProductCard[]> {
  const limit = limitOf(s, 12);
  const hidden = s.hiddenProductIds;
  const notHidden: SQL[] = hidden.length ? [sql`not (p.id = any(${idArray(hidden)}))`] : [];
  switch (s.kind) {
    case "recommended": {
      const [pinned, auto] = await Promise.all([
        cardsByIds(db, point, s.pinnedProductIds),
        listProducts(db, { point, limit: limit + s.pinnedProductIds.length, sort: "relevance", where: notHidden }),
      ]);
      return merge(pinned, auto.items, hidden, limit);
    }
    case "made_in_lamka": {
      const r = await listProducts(db, {
        point,
        limit: Math.max(limit, 10),
        where: [sql`p.category_id in (select id from categories where path <@ 'local')`, ...notHidden],
      });
      return r.items;
    }
    case "featured_products": {
      // Picked by hand; with none picked, well-reviewed items (discovery.ts).
      if (s.pinnedProductIds.length) return (await cardsByIds(db, point, s.pinnedProductIds)).slice(0, limit);
      return (await featuredProducts(db, point, limit + hidden.length)).filter((p) => !hidden.includes(p.id)).slice(0, limit);
    }
    case "best_selling": {
      const [pinned, auto] = await Promise.all([
        cardsByIds(db, point, s.pinnedProductIds),
        bestSelling(db, point, limit + hidden.length + s.pinnedProductIds.length),
      ]);
      return merge(pinned, auto, hidden, limit);
    }
    case "special_offers":
      return specialOffers(db, point, limit, { pinned: s.pinnedProductIds, hidden });
    case "collection": {
      const id = s.config.collectionId;
      if (!id) return [];
      const r = await listProducts(db, {
        point,
        limit,
        where: [
          sql`exists (select 1 from collection_items ci join collections co on co.id = ci.collection_id
            where ci.product_id = p.id and co.id = ${id} and co.is_active and co.archived_at is null
              and (co.starts_at is null or co.starts_at <= now()) and (co.ends_at is null or co.ends_at > now()))`,
        ],
        relevance: sql`(-(select ci.sort from collection_items ci where ci.collection_id = ${id} and ci.product_id = p.id))`,
      });
      return r.items;
    }
    default:
      return [];
  }
}

export const home = os.catalog.home.handler(async ({ input, context: { db } }) => {
  const point = input.point;
  // A valid admin preview link shows the unpublished draft (nothing else changes for that request).
  let rows = await publishedSections(db);
  const previewOk = Boolean(input.preview && verifyPreview(input.preview));
  if (previewOk) {
    const draft = await readDraft(db);
    if (draft) rows = overlayDraft(rows, draft.sections);
  }
  const blocks = [...rows].sort((a, b) => a.position - b.position).filter((r) => r.enabled);
  const on = (kind: string) => blocks.some((b) => b.kind === kind);
  const productBlocks = blocks.filter((b) => SECTION_KEY[b.kind] || b.kind === "collection");

  const [tree, shopsNear, sectionItems, bannerRows, offerRows, ads, collections, trusted, latestPins] = await Promise.all([
    // Always: the hero tiles and the category menu use the tree too.
    categoryTree(db),
    storesNear(db, point, 10),
    Promise.all(productBlocks.map((b) => sectionProducts(db, b, point))),
    on("banners")
      ? db.execute<{ id: string; title: string; subtitle: string | null; href: string; image_key: string | null; alt: string; is_sponsored: boolean; targeting: { pincodes?: string[]; localities?: string[] } | null; ad_id: string | null }>(sql`
          select b.id, b.title, b.subtitle, b.href, b.image_key, b.alt, b.is_sponsored, b.targeting, ad.id as ad_id from banners b
          left join lateral (select a.id from ad_placements a where a.banner_id = b.id and a.kind = 'banner' and a.status in ('scheduled', 'active')
            and a.starts_at <= now() and a.ends_at > now() order by a.starts_at limit 1) ad on true
          where b.placement = 'home_top' and b.archived_at is null
            and ((b.active_from <= now() and (b.active_to is null or b.active_to > now())) or ad.id is not null)
          order by (ad.id is null), b.sort, b.created_at, b.id limit 50`)
      : Promise.resolve({ rows: [] }),
    db.execute<{ code: string; title: string; min_order_paise: string; first_order_only: boolean; category_path: string | null }>(sql`
      select code, title, min_order_paise, first_order_only, category_path from coupons
      where is_active and archived_at is null and store_id is null and valid_from <= now() and (valid_to is null or valid_to > now())
      order by created_at limit 6`),
    db.execute<LiveAd>(sql`
      select id, kind, banner_id, product_id, seller_id, brand_id from ad_placements
      where status in ('scheduled', 'active') and starts_at <= now() and ends_at > now() and kind <> 'banner'
      order by starts_at, id limit 20`),
    db.execute<{ id: string; title: string }>(sql`
      select id, title from collections where id = any(${idArray(blocks.flatMap((b) => (b.config.collectionId ? [b.config.collectionId] : [])))})`),
    on("trusted_sellers")
      ? (() => {
          const b = blocks.find((x) => x.kind === "trusted_sellers")!;
          return trustedSellers(db, point, limitOf(b, 8), (b.config.sellerIds ?? []).filter((x) => typeof x === "string"));
        })()
      : Promise.resolve([] as StoreCard[]),
    (() => {
      const b = blocks.find((x) => x.kind === "new_arrivals");
      return b ? cardsByIds(db, point, b.pinnedProductIds) : Promise.resolve([] as ProductCard[]);
    })(),
  ]);

  // Banners: the visitor's pincode or locality decides targeted ones; a targeted banner is hidden when we don't know.
  const where = { pincode: point?.pincode ?? null, locality: point?.locality?.toLowerCase() ?? null };
  const banners: HomeBanner[] = bannerRows.rows
    .filter((b) => {
      const t = b.targeting;
      if (!t || (!t.pincodes?.length && !t.localities?.length)) return true;
      return (
        (where.pincode != null && (t.pincodes ?? []).includes(where.pincode)) ||
        (where.locality != null && (t.localities ?? []).some((l) => l.toLowerCase() === where.locality))
      );
    })
    .slice(0, HOME_BANNERS_MAX)
    .map((b) => ({
      title: b.title,
      subtitle: b.subtitle,
      href: b.href,
      image: b.image_key ? { key: b.image_key, alt: b.alt } : null,
      // A paid banner is always labelled, whatever the banner's own switch says.
      isSponsored: b.is_sponsored || b.ad_id != null,
      ...(b.ad_id ? { adId: b.ad_id } : {}),
    }));

  // Paid products: first in the page's first product row. A brand advert shows the brand's best item.
  const productAds = ads.rows.filter((a) => a.kind === "featured_product" || a.kind === "featured_brand");
  const sponsored: ProductCard[] = [];
  for (const a of productAds) {
    const card = a.product_id
      ? (await cardsByIds(db, point, [a.product_id]))[0]
      : a.brand_id
        ? (await listProducts(db, { point, limit: 1, where: [sql`p.brand_id = ${a.brand_id}`], sort: "popular" })).items[0]
        : undefined;
    if (card && !sponsored.some((p) => p.id === card.id)) sponsored.push({ ...card, isSponsored: true, adId: a.id });
  }
  const firstProductBlock = productBlocks.findIndex((b) => b.kind !== "made_in_lamka");
  if (sponsored.length && firstProductBlock >= 0) {
    const ids = new Set(sponsored.map((p) => p.id));
    sectionItems[firstProductBlock] = [...sponsored.slice(0, 2), ...sectionItems[firstProductBlock]!.filter((p) => !ids.has(p.id))];
  }

  // Paid shops: first in "Shops near you" (only where the shop delivers).
  let shops = shopsNear;
  const shopAds = ads.rows.filter((x) => x.kind === "featured_seller" && x.seller_id);
  if (shopAds.length) {
    const stores = await db.execute<{ id: string; seller_id: string }>(sql`
      select id, seller_id from stores where seller_id = any(${idArray(shopAds.map((a) => a.seller_id!))}) and deleted_at is null`);
    for (const a of [...shopAds].reverse()) {
      const storeId = stores.rows.find((x) => x.seller_id === a.seller_id)?.id;
      const card = shops.find((s) => s.id === storeId) ?? (await trustedSellers(db, point, 1, [a.seller_id!]))[0];
      if (card) shops = [{ ...card, isSponsored: true, adId: a.id }, ...shops.filter((s) => s.id !== card.id)];
    }
  }
  // The fee checkout will charge at this point (admin rules, 9.7), resolved once for all cards.
  await applyDisplayFees(db, point, [...shops, ...trusted]);

  const nearest = shopsNear[0];
  const titleOf = (b: HomeSectionRow) =>
    b.kind === "collection" ? (collections.rows.find((c) => c.id === b.config.collectionId)?.title ?? b.title) : null;
  const sections = productBlocks
    .map((b, i) => {
      const meta = SECTION_KEY[b.kind];
      return meta
        ? { ...meta, products: sectionItems[i]! }
        : { key: b.key, title: titleOf(b) ?? b.title, href: "/search", products: sectionItems[i]! };
    })
    .filter((s) => s.products.length > 0);

  const layout: HomeLayoutBlock[] = blocks.map((b) => {
    const meta = SECTION_KEY[b.kind];
    return {
      key: b.key,
      kind: b.kind,
      sectionKey: meta ? meta.key : b.kind === "collection" ? b.key : null,
      title: titleOf(b),
      pinned: b.kind === "new_arrivals" ? latestPins : [],
      hiddenIds: b.kind === "new_arrivals" ? b.hiddenProductIds : [],
    };
  });

  return {
    layout,
    ...(input.preview ? { preview: previewOk ? ("ok" as const) : ("expired" as const) } : {}),
    offers: offerRows.rows.map((o) => ({
      code: o.code,
      title: o.title,
      detail: [
        o.first_order_only ? "New customers" : "Any shop",
        o.category_path ? "Handloom and local crafts" : null,
        Number(o.min_order_paise) > 0 && !o.title.includes(formatRs(Number(o.min_order_paise)))
          ? `Above ${formatRs(Number(o.min_order_paise))}`
          : null,
        "Apply at checkout",
      ]
        .filter(Boolean)
        .join(" · "),
    })),
    banners,
    // Deprecated single banner for older app builds.
    banner: banners[0] ?? null,
    promise: {
      etaText: nearest ? etaText(nearest.prepMinutes, nearest.distanceM) : "Not delivering here yet",
      etaShort: nearest?.etaShort ?? "Not yet",
      deliveringNow: nearest
        ? deliveryEstimate({ prepMinutes: nearest.prepMinutes, distanceM: nearest.distanceM }).minMinutes != null
        : false,
      shopsOpen: shopsNear.filter((s) => s.isOpen).length,
      shopsTotal: shopsNear.length,
      products: shopsNear.reduce((n, s) => n + s.productCount, 0),
    },
    categories: tree,
    shopsNear: shops,
    trustedSellers: trusted,
    // Each row is hidden when empty (phase1plan.md Home). Clients render them by key, in this order.
    sections,
  };
});
