"use client";

// A client module: client rails (latest products, recently viewed, wishlist) render these cards too, so the
// code ships either way; being one lets the card read the shopper's language with useT.
import { Badge, Price, cn } from "@toumun/ui-web";
import { useT } from "@toumun/i18n/react";
import { OfferNote } from "./offer-note";
import type { ProductCard as Card } from "@toumun/contracts";
import { adHref, adRel } from "@/lib/ads";
import { AdPixel } from "./ad-pixel";
import { AddButton } from "./add-button";
import { BlurPlaceholder } from "./blur-placeholder";
import { CardLink } from "./card-link";
import { FadeImage } from "./fade-image";
import { LoomTile } from "./loom-tile";
import { CompareToggle } from "./discovery/compare-toggle";
import { WishlistHeart } from "./discovery/wishlist-heart";

/**
 * Card rating: "★ 4.8 · 21" in ink with an amber star. Shown from the first rating, always with the count; with none the
 * card says "No reviews yet" (never "New", which reads as the item's condition).
 */
export function CardRating({ value, count }: { value: number; count: number }) {
  const t = useT();
  if (count < 1) return <span className="text-caption text-ink-3">{t("web.card.noReviews")}</span>;
  return (
    <span className="inline-flex items-center gap-1 text-caption text-ink-2">
      <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 fill-warning">
        <path d="M8 1.2l2.06 4.18 4.6.67-3.33 3.25.79 4.58L8 11.72l-4.12 2.16.79-4.58L1.34 6.05l4.6-.67L8 1.2z" />
      </svg>
      <span aria-hidden="true" className="font-semibold text-ink tabular-nums">
        {value.toFixed(1)}
      </span>
      <span aria-hidden="true" className="tabular-nums">
        · {count.toLocaleString("en-IN")}
      </span>
      <span className="sr-only">{t("web.card.rated", { rating: value.toFixed(1), count })}</span>
    </span>
  );
}

/** Made in Lamka: a small woven notch in the photo's corner instead of another text badge. */
function LoomCorner() {
  const t = useT();
  return (
    <span
      className="pointer-events-none absolute top-0 left-0 size-5"
      title={t("footer.madeInLamka")}
    >
      <svg aria-hidden="true" viewBox="0 0 20 20" className="size-5">
        <path d="M0 0H20L0 20Z" className="fill-ink" />
        <path d="M0 6.5L6.5 0H11L0 11Z" className="fill-navy" />
        <path d="M0 9L9 0" className="stroke-thread" strokeWidth="1.25" />
        <path d="M0 15L15 0" className="stroke-loom" strokeWidth="0.75" strokeDasharray="2 2" />
      </svg>
      <span className="sr-only">{t("footer.madeInLamka")}</span>
    </span>
  );
}

/**
 * Fixed anatomy, so a grid reads like a shelf: photo · name (2 lines) · rating · price · shop · add.
 * The whole card is one link (stretched); the add control sits above it.
 */
export function ProductCard({
  p,
  priority = false,
  className,
}: {
  p: Card;
  priority?: boolean;
  className?: string;
}) {
  const t = useT();
  const local = p.categoryPath?.startsWith("local") ?? false;
  return (
    <article
      className={cn(
        "card-lift group relative flex flex-col rounded-md bg-surface p-2 ring-1 ring-line/60",
        className,
      )}
    >
      <div data-vt-photo className="relative aspect-square overflow-hidden rounded-sm bg-loom">
        <LoomTile category={p.categoryPath} shop={p.store.name} />
        {p.image ? <BlurPlaceholder hash={p.image.blurhash} /> : null}
        {p.image ? (
          <FadeImage
            src={p.image.key}
            alt={p.image.alt}
            fill
            fade={!priority}
            loading={priority ? "eager" : undefined}
            fetchPriority={priority ? "high" : undefined}
            sizes="(min-width: 80rem) 200px, (min-width: 64rem) 17vw, (min-width: 48rem) 25vw, 46vw"
            className="object-cover"
          />
        ) : null}
        {local ? <LoomCorner /> : null}
        <div
          className={cn(
            "absolute top-1.5 flex flex-col items-start gap-1",
            local ? "left-5" : "left-1.5",
          )}
        >
          {p.adId ? <Badge className="bg-surface/90">{t("web.card.sponsored")}</Badge> : null}
          {p.isSecondHand ? (
            <Badge className="bg-surface/90 text-ink">{t("footer.secondHand")}</Badge>
          ) : null}
        </div>
        <WishlistHeart productId={p.id} title={p.title} className="absolute top-1.5 right-1.5" />
        {/* Compare: on larger screens only, where there is room for the side-by-side table.
            Quiet until the card is hovered or focused, or the item is already ticked. */}
        <div className="absolute top-12 right-1.5 hidden transition-opacity duration-150 md:block md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100 md:has-checked:opacity-100">
          <CompareToggle
            item={{
              id: p.id,
              slug: p.slug,
              title: p.title,
              categoryPath: p.categoryPath ?? null,
              imageKey: p.image?.key ?? null,
            }}
          />
        </div>
        {!p.inStock ? (
          <span className="absolute inset-x-0 bottom-0 bg-surface/90 py-1 text-center text-caption font-medium text-ink-2">
            {t("web.card.outOfStock")}
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col px-0.5 pt-2.5">
        <h3 className="line-clamp-2 min-h-10 text-body-sm font-medium text-ink">
          <CardLink
            productId={p.id}
            href={adHref(p.adId, `/p/${p.slug}`)}
            rel={adRel(p.adId)}
            className="decoration-ink-3 group-hover:underline after:absolute after:inset-0 after:rounded-md focus-visible:outline-none"
          >
            {p.title}
          </CardLink>
        </h3>
        <div className="mt-1.5 h-4">
          <CardRating value={p.ratingAvg} count={p.ratingCount} />
        </div>
        <Price
          price={p.pricePaise}
          mrp={p.isSecondHand ? p.pricePaise : p.mrpPaise}
          size="md"
          className="mt-1.5 gap-x-1.5"
          offText={(pct) => t("web.card.percentOff", { pct })}
        />
        <OfferNote offer={p.offer} compact />
        <p className="mt-0.5 truncate text-caption text-ink-3">
          {p.store.isPlatformOwned
            ? t("web.card.soldByNeikart")
            : t("web.card.soldByShop", { shop: p.store.name })}{" "}
          · {p.store.locality}
        </p>
        <div className="relative z-10 mt-auto pt-2.5">
          <AddButton p={p} full />
        </div>
      </div>
      <AdPixel adId={p.adId} />
    </article>
  );
}

const GRID = "grid grid-cols-2 gap-1.5 sm:gap-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5";

/**
 * Dense grid for listings. `wide` uses six columns on large screens (full-width pages without a sidebar).
 * `eager`: how many leading photos load first. Only for grids at the top of a page; rows further down keep 0
 * so they don't compete with the page's main photo.
 */
export function ProductGrid({
  items,
  className,
  wide = false,
  eager = 0,
}: {
  items: Card[];
  className?: string;
  wide?: boolean;
  eager?: number;
}) {
  return (
    <ul className={cn(GRID, wide && "xl:grid-cols-6", className)}>
      {items.map((p, i) => (
        <li key={p.id} className="flex">
          <ProductCard p={p} priority={i < eager} className="w-full" />
        </li>
      ))}
    </ul>
  );
}

/** Horizontal rail on phones and tablets, a six-up row on desktop. */
export function ProductRail({ items, max = 12 }: { items: Card[]; max?: number }) {
  return (
    <ul className="-mx-3 flex snap-x snap-mandatory scroll-px-3 scrollbar-none gap-1.5 overflow-x-auto px-3 pb-1 sm:-mx-5 sm:scroll-px-5 sm:gap-2 sm:px-5 lg:mx-0 lg:grid lg:grid-cols-5 lg:overflow-visible lg:px-0 xl:grid-cols-6">
      {items.slice(0, max).map((p, i) => (
        <li
          key={p.id}
          className={cn(
            "flex w-[42vw] max-w-52 shrink-0 snap-start lg:w-auto lg:max-w-none",
            i >= 5 && "lg:hidden xl:flex",
            i >= 6 && "xl:hidden",
          )}
        >
          <ProductCard p={p} className="w-full" />
        </li>
      ))}
    </ul>
  );
}

/** Placeholder grid shown while a listing streams in. */
export function ProductGridSkeleton({
  count = 10,
  className,
}: {
  count?: number;
  className?: string;
}) {
  return (
    <ul className={cn(GRID, className)} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className="flex flex-col gap-2 rounded-md bg-surface p-2 ring-1 ring-line/60">
          <div className="shimmer aspect-square rounded-sm" />
          <div className="h-4 w-11/12 rounded-xs bg-sunken" />
          <div className="h-4 w-2/3 rounded-xs bg-sunken" />
          <div className="h-5 w-1/3 rounded-xs bg-sunken" />
          <div className="mt-1 h-10 rounded-sm bg-sunken" />
        </li>
      ))}
    </ul>
  );
}
