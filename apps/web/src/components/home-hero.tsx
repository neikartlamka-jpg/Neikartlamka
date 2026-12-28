import Image from "@/components/img";
import type React from "react";
import Link from "@/components/link";
import {
  ArrowCounterClockwise,
  CaretRight,
  HandCoins,
  LockKey,
  SealCheck,
} from "@phosphor-icons/react/ssr";
import type { ProductCard, StoreCard } from "@toumun/contracts";
import { SelvedgeStripe } from "@toumun/ui-web";
import { formatINR } from "@toumun/utils/money";
import { getT } from "@/lib/prefs";
import { richText } from "@/lib/rich-text";

interface Tile {
  title: string;
  note: string;
  href: string;
  image: string;
}

/** Search terms, not copy: they are what people type, so they stay as written. */
const POPULAR = ["Sticky rice", "Puan", "King chilli", "Power bank"];

const rise = (i: number) => ({ "--i": i }) as React.CSSProperties;

/**
 * First screen: short, fixed copy and the shopper's delivery area, beside one thing a Lamka maker
 * made. Three collections sit to the right. No countdowns, no invented urgency.
 */
export async function HomeHero({
  promise,
  tiles,
  feature,
  place,
}: {
  promise: {
    etaShort: string;
    deliveringNow: boolean;
    shopsOpen: number;
    shopsTotal: number;
    products: number;
  };
  tiles: Tile[];
  /** The delivery area the shopper picked, e.g. "New Lamka". */
  place: string;
  feature?: { product: ProductCard; shop: StoreCard } | null;
}) {
  const t = await getT();
  const photo = feature?.product.image;

  return (
    <section
      aria-labelledby="hero-title"
      className="grid grid-cols-1 gap-2 lg:grid-cols-[1.25fr_1fr] lg:gap-3"
    >
      <div className="relative flex flex-col overflow-hidden rounded-md bg-[#f7f3ea] ring-1 ring-[#e6dfcf]">
        <SelvedgeStripe height={6} />
        <div className="grid flex-1 grid-cols-1 gap-5 p-5 sm:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] sm:gap-6 sm:p-7">
          <div className="flex min-w-0 flex-col">
            <p className="hero-rise inline-flex w-fit items-center gap-2 text-caption text-ink-2">
              <span
                aria-hidden="true"
                className={`size-1.5 rounded-full ${promise.shopsOpen > 0 ? "bg-success" : "bg-control"}`}
              />
              {richText(t("web.home.hero.deliveringTo"), {
                place: <span className="font-semibold text-ink">{place}</span>,
              })}
              <span aria-hidden="true" className="text-ink-3">
                ·
              </span>
              {t("web.home.hero.shopsOpen", { count: promise.shopsOpen })}
            </p>
            <h1
              id="hero-title"
              className="tracking-tight mt-3 max-w-[16ch] text-h1 font-semibold text-balance text-ink sm:text-display"
            >
              <span className="hero-rise block" style={rise(1)}>
                {t("web.home.hero.title1")}
              </span>
              <span className="hero-rise block text-navy" style={rise(2)}>
                {t("web.home.hero.title2")}
              </span>
            </h1>
            <p
              className="hero-rise mt-3 max-w-[40ch] text-body-sm text-ink-2 sm:text-body"
              style={rise(3)}
            >
              {t("web.home.hero.sub")}
            </p>
            <div
              className="hero-rise mt-5 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap"
              style={rise(4)}
            >
              <Link
                href="/c/local"
                className="group inline-flex h-11 items-center justify-center gap-1 rounded-sm bg-navy px-2.5 text-body-sm font-semibold whitespace-nowrap text-white transition-[background-color,transform] duration-150 hover:bg-navy-pressed active:scale-[0.97] sm:gap-1.5 sm:px-4"
              >
                {/* One line on every phone: the caret steps aside below 360 px. */}
                <span className="sm:hidden">{t("footer.madeInLamka")}</span>
                <span className="hidden sm:inline">{t("web.home.hero.shopMadeInLamka")}</span>
                <CaretRight
                  size={14}
                  weight="bold"
                  aria-hidden
                  className="hidden shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 min-[360px]:block"
                />
              </Link>
              <Link
                href="/shops"
                className="inline-flex h-11 items-center justify-center rounded-sm bg-surface px-2.5 text-body-sm whitespace-nowrap font-semibold text-navy ring-1 ring-line transition-[background-color,transform] duration-150 hover:bg-navy-subtle active:scale-[0.97] sm:px-4"
              >
                {t("web.home.hero.allShops", { count: promise.shopsTotal })}
              </Link>
            </div>
            <p className="mt-auto hidden flex-wrap items-center gap-x-3 gap-y-1 pt-6 text-caption text-ink-3 sm:flex">
              {t("web.home.hero.popular")}
              {POPULAR.map((q) => (
                <Link
                  key={q}
                  href={`/search?q=${encodeURIComponent(q)}`}
                  className="font-medium text-ink-2 underline decoration-line underline-offset-4 hover:text-navy hover:decoration-navy"
                >
                  {q}
                </Link>
              ))}
            </p>
          </div>

          {feature && photo ? (
            <figure
              className="hero-rise relative min-h-56 overflow-hidden rounded-sm bg-sunken sm:min-h-0"
              style={rise(2)}
            >
              <Link href={`/p/${feature.product.slug}`} className="group absolute inset-0 block">
                <Image
                  src={photo.key}
                  alt={photo.alt || feature.product.title}
                  fill
                  preload
                  fetchPriority="high"
                  sizes="(min-width: 64rem) 300px, (min-width: 40rem) 40vw, 100vw"
                  className="hero-photo ease-out object-cover transition-transform duration-700 group-hover:scale-[1.03]"
                />
              </Link>
              <figcaption className="backdrop-blur-sm pointer-events-none absolute inset-x-2 bottom-2 rounded-sm bg-surface/95 px-3 py-2.5 shadow-e1">
                <p className="line-clamp-2 text-body-sm font-semibold text-ink">
                  {feature.product.title}
                </p>
                <p className="mt-0.5 text-caption text-ink-3">
                  {t("web.home.hero.madeBy", {
                    shop: feature.shop.name,
                    locality: feature.shop.locality,
                  })}
                </p>
              </figcaption>
            </figure>
          ) : null}
        </div>
      </div>

      <ul
        className="grid grid-cols-3 gap-2 lg:grid-cols-2 lg:grid-rows-2 lg:gap-3"
        aria-label={t("web.home.hero.collections")}
      >
        {tiles.map((t, i) => (
          <li key={t.href} className={i === 0 ? "lg:row-span-2" : ""}>
            <Link
              href={t.href}
              className="group flex h-full flex-col overflow-hidden rounded-md bg-surface shadow-e1 ring-1 ring-line/70 transition-[box-shadow,transform] duration-200 hover:shadow-e2 active:scale-[0.98] [@media(hover:hover)]:hover:-translate-y-0.5"
            >
              <span className="relative block aspect-[4/3] w-full bg-sunken lg:aspect-auto lg:min-h-28 lg:flex-1">
                <Image
                  src={t.image}
                  alt=""
                  fill
                  loading={i === 0 ? "eager" : undefined}
                  sizes="(min-width: 64rem) 260px, 33vw"
                  className="ease-out object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                />
              </span>
              <span className="flex items-center justify-between gap-2 px-2.5 py-2 sm:px-3">
                <span className="min-w-0">
                  <span className="line-clamp-1 block text-caption font-semibold text-ink sm:text-body-sm">
                    {t.title}
                  </span>
                  <span className="hidden truncate text-caption text-ink-3 sm:block">{t.note}</span>
                </span>
                <CaretRight
                  size={14}
                  weight="bold"
                  aria-hidden
                  className="hidden shrink-0 text-ink-3 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-ink sm:block"
                />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Cash on delivery limit shown in the promise row. */
const COD_LIMIT_PAISE = 300_000;

/** The four promises, as one slim row. Reused on product, cart and checkout pages. */
export async function TrustBar({ className }: { className?: string }) {
  const t = await getT();
  const TRUST = [
    {
      icon: HandCoins,
      title: t("checkout.cod"),
      body: t("web.home.trust.codBody", { amount: formatINR(COD_LIMIT_PAISE) }),
    },
    {
      icon: ArrowCounterClockwise,
      title: t("web.home.trust.returns"),
      body: t("web.home.trust.returnsBody"),
    },
    { icon: SealCheck, title: t("web.home.trust.verified"), body: t("web.home.trust.verifiedBody") },
    { icon: LockKey, title: t("web.home.trust.secure"), body: t("web.home.trust.secureBody") },
  ];
  return (
    <ul
      className={`grid grid-cols-2 gap-px overflow-hidden rounded-md bg-line shadow-e1 ring-1 ring-line/70 lg:grid-cols-4 ${className ?? ""}`}
      aria-label={t("web.home.trust")}
    >
      {TRUST.map(({ icon: Icon, title, body }) => (
        <li
          key={title}
          className="flex items-center gap-2.5 bg-surface px-3 py-2.5 sm:px-4 sm:py-3"
        >
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-navy-subtle text-navy">
            <Icon size={18} aria-hidden />
          </span>
          <span className="min-w-0">
            <span className="block text-caption font-semibold text-ink sm:text-body-sm">
              {title}
            </span>
            <span className="block text-caption text-pretty text-ink-3">{body}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
