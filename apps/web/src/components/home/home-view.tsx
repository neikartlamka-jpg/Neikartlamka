import { Fragment } from "react";
import Link from "@/components/link";
import { safe } from "@toumun/api-client";
import { CaretRight } from "@phosphor-icons/react/ssr";
import { EmptyState, SelvedgeStripe, cn } from "@toumun/ui-web";
import {
  DEFAULT_HOME_LAYOUT_KINDS,
  LATEST_PRODUCTS_FILTERS,
  type HomeLayoutBlock,
  type ProductCard as Card,
  type StoreCard,
} from "@toumun/contracts";
import type { MessageKey } from "@toumun/i18n";
import { BannerSet } from "@/components/banner-set";
import { CategoryCircles } from "@/components/category-circles";
import { HelpStrip } from "@/components/discovery/help-strip";
import { BuyAgain } from "@/components/discovery/buy-again";
import { RecentlyViewed } from "@/components/discovery/recently-viewed";
import { HomeHero, TrustBar } from "@/components/home-hero";
import { LatestProducts } from "@/components/latest-products";
import { ProductCard, ProductRail } from "@/components/product-card";
import { Shelf } from "@/components/shelf";
import { ShopCard } from "@/components/shop-card";
import { Spotlight } from "@/components/spotlight";
import { api } from "@/lib/api";
import type { pointOf, Place } from "@/lib/location";
import { getT } from "@/lib/prefs";

type Home = Awaited<ReturnType<typeof api.catalog.home>>;
type Point = ReturnType<typeof pointOf>;

/** Labels are `web.home.shopFilter.<key>`. */
export const SHOP_FILTERS = ["nearest", "fastest", "rating", "free", "open"] as const;
export type ShopFilter = (typeof SHOP_FILTERS)[number];

const etaMinutes = (s: StoreCard) => Number(/^(\d+)/.exec(s.etaShort)?.[1] ?? 999);

function applyShopFilter(shops: StoreCard[], f: ShopFilter): StoreCard[] {
  switch (f) {
    case "fastest":
      return [...shops].sort((a, b) => etaMinutes(a) - etaMinutes(b));
    case "rating":
      return shops.filter((s) => s.ratingAvg >= 4.5).sort((a, b) => b.ratingAvg - a.ratingAvg);
    case "free":
      return shops.filter((s) => s.deliveryFeePaise === 0 || s.freeDeliveryAbovePaise != null);
    case "open":
      return shops.filter((s) => s.isOpen);
    default:
      return shops;
  }
}

export const LATEST_PAGE = 12;

/** The first page of "Latest products"; the page starts this together with catalog.home so neither waits. */
export const latestFirstPage = (point: Point) =>
  safe(
    api.catalog.search({
      q: "",
      sort: "newest",
      filters: LATEST_PRODUCTS_FILTERS,
      limit: LATEST_PAGE,
      point,
    }),
  );

/** Ways to browse that used to be rails of their own; now one quiet line of links. */
const MORE_WAYS: { label: MessageKey; href: string }[] = [
  { label: "web.home.moreWays.rating", href: "/search?sort=rating" },
  { label: "web.home.moreWays.priceAsc", href: "/search?sort=price_asc" },
  { label: "footer.newThisWeek", href: "/search?sort=newest" },
  { label: "footer.secondHand", href: "/c/second-hand" },
];

/** Headings for the optional product rows the team can switch on (Website → Homepage). */
const ROW_COPY: Partial<Record<string, { title: MessageKey; note: MessageKey }>> = {
  featured_products: { title: "web.home.featuredTitle", note: "web.home.featuredNote" },
  best_selling: { title: "web.home.bestSellingTitle", note: "web.home.bestSellingNote" },
  special_offers: { title: "web.home.offersTitle", note: "web.home.offersNote" },
};

/** A product appears in at most one rail on the page: earlier rails win. */
function dedupe(rails: Card[][]): Card[][] {
  const seen = new Set<string>();
  return rails.map((items) =>
    items.filter((p) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    }),
  );
}

/** The approved order, for an API that sends no layout (older build). */
const DEFAULT_LAYOUT: HomeLayoutBlock[] = DEFAULT_HOME_LAYOUT_KINDS.map((kind) => ({
  key: kind,
  kind,
  sectionKey: kind === "recommended" ? "popular" : kind === "made_in_lamka" ? "local" : null,
  title: null,
  pinned: [],
  hiddenIds: [],
}));

/**
 * The home page, drawn block by block in the order the team published (Website → Homepage). With the approved
 * default it is exactly the phase 1 page: categories → hero → trust bar → banners → Popular near you → Made in
 * Lamka → Shops near → Recently viewed → Buy again → Latest products → help. A server component: switching blocks
 * on or off adds no script to the page.
 */
export async function HomeView({
  home,
  place,
  point,
  filter,
  latest,
}: {
  /** The first page of new arrivals, fetched alongside `home` (see `latestFirstPage`). */
  latest: Awaited<ReturnType<typeof latestFirstPage>>;
  home: Home;
  place: Place;
  point: Point;
  filter: ShopFilter;
}) {
  const t = await getT();
  const layout = home.layout.length > 0 ? home.layout : DEFAULT_LAYOUT;
  const has = (kind: string) => layout.some((b) => b.kind === kind);
  const latestBlock = layout.find((b) => b.kind === "new_arrivals");
  const hidden = new Set(latestBlock?.hiddenIds ?? []);

  const section = (key: string | null) =>
    key ? home.sections.find((s) => s.key === key) : undefined;
  const local = section("local");
  const popular = section("popular");

  // Spotlight: the shop behind the first "Made in Lamka" item.
  const makerStory =
    has("made_in_lamka") && local?.products[0]
      ? await safe(api.catalog.store({ slug: local.products[0].store.slug, point }))
      : null;

  const makerSlug = local?.products[0]?.store.slug;
  const maker = home.shopsNear.find((s) => s.slug === makerSlug);

  // Hero: one thing a Lamka maker made, ideally not the shop the spotlight below already tells.
  const localItems = (local?.products ?? []).filter((p) => p.image && !p.store.isPlatformOwned);
  // Prefer a shop that makes or grows what it sells, so the quote and the photo belong together.
  const shopOf = (slug: string) => home.shopsNear.find((s) => s.slug === slug);
  const makes = (slug: string) =>
    /hand|loom|weav|grow|farm|picked|made/i.test(shopOf(slug)?.tagline ?? "");
  const featureItem =
    localItems.find((p) => makes(p.store.slug) && p.store.slug !== makerSlug) ??
    localItems.find((p) => makes(p.store.slug)) ??
    localItems[0];
  const featureShop = featureItem ? shopOf(featureItem.store.slug) : undefined;
  const feature = featureItem && featureShop ? { product: featureItem, shop: featureShop } : null;

  const cat = (slug: string) => home.categories.find((c) => c.slug === slug);
  const tiles = [
    { slug: "second-hand", title: t("footer.secondHand"), note: t("web.home.tile.secondHandNote") },
    { slug: "grocery", title: t("web.home.tile.grocery"), note: t("web.home.tile.groceryNote") },
    {
      slug: "electronics",
      title: t("web.home.tile.electronics"),
      note: t("web.home.tile.electronicsNote"),
    },
  ].flatMap((x) => {
    const c = cat(x.slug);
    return c?.image ? [{ title: x.title, note: x.note, href: c.href, image: c.image.key }] : [];
  });

  // Rows share no product: "Made in Lamka" first (as before), then the rest in the order they are drawn.
  const railBlocks = layout.filter((b) => b.kind !== "made_in_lamka" && section(b.sectionKey));
  const railItems = dedupe([
    local?.products ?? [],
    ...railBlocks.map((b) => section(b.sectionKey)!.products),
  ]);
  const localItems_ = railItems[0]!;
  const itemsFor = (b: HomeLayoutBlock) => railItems[railBlocks.indexOf(b) + 1] ?? [];

  const latestPage = latestBlock ? latest.data?.page : undefined;
  const latestFirst = latestPage
    ? [
        ...(latestBlock?.pinned ?? []),
        ...latestPage.items.filter(
          (p) => !hidden.has(p.id) && !latestBlock?.pinned.some((x) => x.id === p.id),
        ),
      ]
    : [];
  // "Meet the maker" only when there is a real photo of their work to show.
  const showMaker = Boolean(maker && makerStory?.data?.store.story && maker.previews.length > 0);
  const shops = applyShopFilter(home.shopsNear, filter);

  const block = (b: HomeLayoutBlock) => {
    switch (b.kind) {
      case "categories":
        return (
          <Shelf
            id="cats"
            title={t("web.home.shopByCategory")}
            hideTitle
            bodyClassName="py-3 sm:py-3"
          >
            <CategoryCircles items={home.categories} />
          </Shelf>
        );
      case "hero":
        return (
          <>
            <HomeHero promise={home.promise} tiles={tiles} feature={feature} place={place.label} />
            <TrustBar />
          </>
        );
      case "banners":
        return home.banners.length > 0 ? <BannerSet banners={home.banners} /> : null;
      case "recommended": {
        const items = itemsFor(b);
        return popular && items.length > 0 ? (
          <Shelf
            id="sec-popular"
            title={t("web.home.popularTitle")}
            note={t("web.home.popularNote", { place: place.label })}
            href={popular.href}
          >
            <ProductRail items={items} />
            <nav aria-label={t("web.home.moreWays")} className="mt-4 border-t border-line pt-3">
              <ul className="flex flex-wrap items-center gap-x-1 gap-y-1 text-body-sm">
                <li className="mr-1 text-ink-3">{t("web.home.browseBy")}</li>
                {MORE_WAYS.map((w) => (
                  <li key={w.href}>
                    <Link
                      href={w.href}
                      className="inline-flex h-9 items-center gap-0.5 rounded-sm px-2 font-medium text-navy hover:bg-navy-subtle"
                    >
                      {t(w.label)} <CaretRight size={12} weight="bold" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          </Shelf>
        ) : null;
      }
      case "made_in_lamka":
        return local && localItems_.length > 0 ? (
          <section aria-labelledby="sec-local" className="flex flex-col gap-2.5 sm:gap-3">
            <SelvedgeStripe height={6} />
            <Shelf
              id="sec-local"
              title={t("footer.madeInLamka")}
              note={t("web.home.localNote")}
              href={local.href}
            >
              <div
                className={cn(
                  "grid gap-3 lg:gap-4",
                  showMaker && "lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]",
                )}
              >
                <ul
                  className={cn(
                    "grid grid-cols-2 content-start gap-1.5 sm:gap-2",
                    showMaker
                      ? "sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4"
                      : "sm:grid-cols-4 lg:grid-cols-6",
                  )}
                >
                  {localItems_.slice(0, showMaker ? 4 : 6).map((p) => (
                    <li key={p.id} className="flex">
                      <ProductCard p={p} className="w-full" />
                    </li>
                  ))}
                </ul>
                {showMaker ? (
                  <div className="story-reveal">
                    <Spotlight
                      s={maker!}
                      story={makerStory!.data!.store.story!}
                      avoid={localItems_.flatMap((p) => (p.image ? [p.image.key] : []))}
                    />
                  </div>
                ) : null}
              </div>
            </Shelf>
          </section>
        ) : null;
      case "shops_near":
        return (
          <Shelf
            id="shops"
            title={t("web.home.shopsNear", { place: place.label })}
            note={t("web.home.shopsNearNote", {
              open: home.promise.shopsOpen,
              total: home.promise.shopsTotal,
              pincode: place.pincode,
            })}
            href="/shops"
            hrefLabel={t("web.home.allShops")}
          >
            <div className="scroll-mt-40" id="shops-near" />
            <nav
              aria-label={t("web.home.filterShops")}
              className="-mx-3 mb-3 scrollbar-none overflow-x-auto px-3 sm:-mx-5 sm:px-5"
            >
              <ul className="flex gap-1.5">
                {SHOP_FILTERS.map((f) => {
                  const active = f === filter;
                  return (
                    <li key={f} className="shrink-0">
                      <Link
                        href={f === "nearest" ? "/#shops-near" : `/?shops=${f}#shops-near`}
                        scroll={false}
                        aria-current={active ? "true" : undefined}
                        className={cn(
                          "inline-flex h-9 items-center rounded-full border px-3.5 text-body-sm font-medium transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97]",
                          active
                            ? "border-ink bg-ink text-white"
                            : "border-line bg-surface text-ink hover:border-ink",
                        )}
                      >
                        {t(`web.home.shopFilter.${f}`)}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
            {shops.length > 0 ? (
              <ShopRow shops={shops} />
            ) : (
              <EmptyState
                title={t("web.home.noShops")}
                body={t("web.home.noShopsBody")}
                className="py-8"
              />
            )}
          </Shelf>
        );
      case "trusted_sellers":
        return home.trustedSellers.length > 0 ? (
          <Shelf
            id="sec-trusted"
            title={t("web.home.trustedTitle")}
            note={t("web.home.trustedNote")}
            href="/shops"
          >
            <ShopRow shops={home.trustedSellers} />
          </Shelf>
        ) : null;
      case "recently_viewed":
        return <RecentlyViewed point={point} />;
      case "buy_again":
        return <BuyAgain point={point} />;
      case "new_arrivals":
        return latestPage && latestFirst.length > 0 ? (
          <Shelf
            id="latest"
            title={t("web.browse.latestProducts")}
            note={t("web.home.latestNote")}
            href="/search?sort=newest&cond=new"
            bodyClassName="px-1.5 sm:px-3"
          >
            <LatestProducts
              first={latestFirst}
              nextCursor={latestPage.nextCursor}
              total={latestPage.total}
              point={point}
              filters={LATEST_PRODUCTS_FILTERS}
              pageSize={LATEST_PAGE}
              hiddenIds={b.hiddenIds}
            />
          </Shelf>
        ) : null;
      case "customer_support":
        return <HelpStrip />;
      default: {
        // Featured, best sellers, special offers and collections: a product row with its own heading.
        const s = section(b.sectionKey);
        const items = itemsFor(b);
        if (!s || items.length === 0) return null;
        const copy = ROW_COPY[b.kind];
        return (
          <Shelf
            id={`sec-${b.key.replace(/[^a-z0-9-]/gi, "-")}`}
            title={copy ? t(copy.title) : (b.title ?? s.title)}
            note={copy ? t(copy.note) : undefined}
            href={s.href}
          >
            <ProductRail items={items} />
          </Shelf>
        );
      }
    }
  };

  return (
    <div className="container-page flex flex-col gap-2.5 pt-2.5 sm:gap-3 sm:pt-3">
      {layout.map((b) => {
        const node = block(b);
        return node ? <Fragment key={b.key}>{node}</Fragment> : null;
      })}
    </div>
  );
}

/** Shops: a swipe row on phones, a grid from tablets up. */
function ShopRow({ shops }: { shops: StoreCard[] }) {
  return (
    <ul className="-mx-3 flex snap-x scrollbar-none gap-3 overflow-x-auto px-3 sm:-mx-5 sm:px-5 md:mx-0 md:grid md:grid-cols-3 md:overflow-visible md:px-0 lg:grid-cols-4">
      {shops.slice(0, 8).map((s, i) => (
        <li
          key={s.id}
          className={cn(
            "flex w-[70vw] max-w-72 shrink-0 snap-start md:w-auto md:max-w-none",
            i >= 6 && "md:hidden lg:flex",
          )}
        >
          <ShopCard s={s} className="w-full" />
        </li>
      ))}
    </ul>
  );
}
