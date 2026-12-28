import type { Metadata } from "next";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import {
  ArrowCounterClockwise,
  CaretDown,
  CaretRight,
  HandCoins,
  SealCheck,
  SealWarning,
  Storefront,
  Tag,
  WhatsappLogo,
} from "@phosphor-icons/react/ssr";
import { isDefinedError, safe } from "@toumun/api-client";
import type { ProductDetail } from "@toumun/contracts";
import { SECOND_HAND_RETURN_DAYS } from "@toumun/domain";
import type { Locale, Translate } from "@toumun/i18n";
import { Avatar, Badge, Stars, buttonClass, cn } from "@toumun/ui-web";
import { formatINR } from "@toumun/utils/money";
import { formatDate } from "@toumun/utils/date";
import { BuyBox } from "@/components/buy-box";
import { buyBoxProduct } from "@/lib/buy-box-product";
import { CompareToggle } from "@/components/discovery/compare-toggle";
import { RecentlyViewed } from "@/components/discovery/recently-viewed";
import { ReportReview } from "@/components/discovery/report-review";
import { WishlistHeart } from "@/components/discovery/wishlist-heart";
import { TrackView } from "@/components/discovery/track-view";
import { Gallery } from "@/components/gallery";
import { CardRating, ProductGrid, ProductRail } from "@/components/product-card";
import { RatingPill } from "@/components/rating-pill";
import { Shelf } from "@/components/shelf";
import { api } from "@/lib/api";
import { arrivalIn, distanceText } from "@/lib/format";
import { specLabelIn } from "@/lib/spec-labels";
import { uniqueSpecs } from "@toumun/utils/spec-labels";
import { getPlace, pointOf } from "@/lib/location";
import { getPrefs, getT } from "@/lib/prefs";
import { PageTransition } from "@/components/page-transition";
import { JsonLd, absoluteUrl, breadcrumbLd, productLd } from "@/lib/seo";
import { ReviewPhotoStrip } from "@/components/reviews/review-photos";

const load = cache(async (slug: string) => {
  const place = await getPlace();
  const { data, error } = await safe(api.catalog.product({ slug, point: pointOf(place) }));
  if (error) {
    if (isDefinedError(error) || (error as { code?: string }).code === "NOT_FOUND") return null;
    throw error;
  }
  return { p: data, place };
});

export async function generateMetadata({ params }: PageProps<"/p/[slug]">): Promise<Metadata> {
  const [r, t] = await Promise.all([params.then(({ slug }) => load(slug)), getT()]);
  if (!r) return { title: t("web.product.notFound") };
  const description = r.p.description.slice(0, 155);
  const url = absoluteUrl(`/p/${r.p.slug}`);
  return {
    title: r.p.title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      url,
      title: r.p.title,
      description,
      siteName: "NEIKart",
      locale: "en_IN",
    },
    twitter: { card: "summary_large_image" },
  };
}

/**
 * The histogram must agree with the headline: same number of ratings, same average (±0.1).
 * With fewer than 5 ratings, or data that disagrees, we show the average alone.
 */
function trustworthyBreakdown(p: ProductDetail): number[] | null {
  const counts = p.ratingBreakdown;
  const total = counts.reduce((a, b) => a + b, 0);
  if (total < 5 || total !== p.ratingCount) return null;
  const avg = counts.reduce((a, n, i) => a + n * (i + 1), 0) / total;
  return Math.abs(avg - p.ratingAvg) <= 0.1 ? counts : null;
}

/** "Arrives tomorrow, 8–9 am · ₹20 delivery (free over ₹499)" — said once, right under the price. */
function deliveryPromise(
  p: ProductDetail,
  place: { label: string; pincode: string },
  t: Translate,
  locale: Locale,
) {
  const d = p.delivery;
  if (!d.deliverable)
    return {
      lead: t("web.product.notDelivered"),
      fee: null,
      to: `${place.label} · ${place.pincode}`,
    };
  const fee =
    d.feePaise === 0
      ? t("web.product.freeDelivery")
      : d.freeAbovePaise
        ? t("web.product.deliveryFeeFreeOver", {
            fee: formatINR(d.feePaise),
            threshold: formatINR(d.freeAbovePaise),
          })
        : t("web.product.deliveryFee", { fee: formatINR(d.feePaise) });
  return { lead: arrivalIn(locale, d.etaText, t), fee, to: `${place.label} · ${place.pincode}` };
}

export default async function ProductPage({ params }: PageProps<"/p/[slug]">) {
  const [r, t] = await Promise.all([params.then(({ slug }) => load(slug)), getT()]);
  if (!r) notFound();
  const { p, place } = r;
  const breakdown = trustworthyBreakdown(p);
  const total = breakdown?.reduce((a, b) => a + b, 0) ?? 0;
  // A product appears once per page: "More from this shop" owns the shop's items.
  const fromStoreIds = new Set(p.fromStore.map((x) => x.id));
  const related = p.related.filter((x) => !fromStoreIds.has(x.id) && x.id !== p.id);
  const { locale } = await getPrefs();
  const promise = deliveryPromise(p, place, t, locale);
  const allSpecs: [string, string][] = [
    ...(p.brand ? [[t("web.product.brand"), p.brand] as [string, string]] : []),
    ...Object.entries(p.attrs).map(([k, v]) => [specLabelIn(locale, k, t), String(v)] as [string, string]),
    [t("web.product.countryOfOrigin"), p.countryOfOrigin],
    ...Object.entries(p.legal).map(([k, v]) => [specLabelIn(locale, k, t), v] as [string, string]),
    ...(p.hsnCode ? [[t("web.product.hsnCode"), p.hsnCode] as [string, string]] : []),
    [t("web.product.gst"), t("web.product.gstValue", { rate: p.gstRateBps / 100 })],
  ];
  // "weight" (attributes) and "netQuantity" (legal) both read "Net quantity": shown once when the value repeats.
  const specs = uniqueSpecs(allSpecs);

  const panel = "rounded-md bg-surface shadow-e1 ring-1 ring-line/70";
  const shopName = p.store.isPlatformOwned ? "NEIKart" : p.store.name;

  return (
    <PageTransition>
      <JsonLd
        data={[
          productLd(p),
          breadcrumbLd([...p.breadcrumbs, { name: p.title, href: `/p/${p.slug}` }]),
        ]}
      />
      <div className="container-page flex flex-col gap-2.5 pt-2 sm:gap-3 sm:pt-3">
        <nav aria-label={t("web.product.breadcrumb")} className="scrollbar-none overflow-x-auto">
          <ol className="flex h-8 items-center gap-1 text-caption whitespace-nowrap text-ink-2 sm:text-body-sm">
            <li>
              <Link href="/" className="hover:text-ink hover:underline">
                {t("nav.home")}
              </Link>
            </li>
            {p.breadcrumbs.map((b) => (
              <li key={b.href} className="flex items-center gap-1">
                <CaretRight size={12} aria-hidden className="text-ink-3" />
                <Link href={b.href} className="hover:text-ink hover:underline">
                  {b.name}
                </Link>
              </li>
            ))}
            <li className="flex min-w-0 items-center gap-1" aria-current="page">
              <CaretRight size={12} aria-hidden className="text-ink-3" />
              <span className="truncate text-ink-3">{p.title}</span>
            </li>
          </ol>
        </nav>

        <div className={`${panel} pdp-grid gap-x-8 gap-y-4 p-3 sm:p-5`}>
          <div className="[grid-area:g]">
            <Gallery
              images={p.images}
              title={p.title}
              productId={p.id}
              category={p.category.path}
              shop={p.store.name}
            />
          </div>

          <header className="min-w-0 border-b border-line pb-4 [grid-area:h]">
            <Link
              href={`/s/${p.store.slug}`}
              className="text-body-sm font-medium text-navy hover:underline"
            >
              {t("web.product.visitShop", { shop: shopName })}
            </Link>
            <div className="mt-1 flex flex-wrap gap-2 empty:hidden">
              {p.secondHand ? (
                <Badge className="inline-flex items-center gap-1">
                  <Tag size={12} aria-hidden />{" "}
                  {t("web.product.secondHandCondition", {
                    condition: t(`condition.${p.secondHand.condition}`),
                  })}
                </Badge>
              ) : null}
            </div>
            <h1 className="mt-1 text-h2 font-semibold text-balance text-ink sm:text-h1">
              {p.brand ? <span className="font-normal text-ink-2">{p.brand} </span> : null}
              {p.title}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <a href="#reviews" className="rounded-xs hover:underline">
                <CardRating value={p.ratingAvg} count={p.ratingCount} />
              </a>
              {p.soldCount > 0 ? (
                <span className="text-caption text-ink-3">{t("web.product.bought", { count: p.soldCount })}</span>
              ) : null}
              {p.brand && p.brandSlug ? (
                <Link
                  href={`/search?brand=${encodeURIComponent(p.brandSlug)}`}
                  className="text-caption font-medium text-navy hover:underline"
                >
                  {t("web.product.moreFromBrand", { brand: p.brand })}
                </Link>
              ) : null}
            </div>
            <TrackView productId={p.id} />
            <div className="mt-1 flex flex-wrap items-center gap-x-6">
              <WishlistHeart productId={p.id} title={p.title} variant="page" />
              <CompareToggle
                variant="page"
                item={{
                  id: p.id,
                  slug: p.slug,
                  title: p.title,
                  categoryPath: p.category.path,
                  imageKey: p.images[0]?.key ?? null,
                }}
              />
            </div>
          </header>

          <aside
            aria-label={t("web.product.buy")}
            className="contents xl:sticky xl:top-32 xl:flex xl:flex-col xl:gap-3 xl:self-start xl:[grid-area:a]"
          >
            <div className="[grid-area:b] xl:rounded-md xl:p-4 xl:ring-1 xl:ring-line">
              <BuyBox p={buyBoxProduct(p)} promise={promise} />
            </div>
            <DeliveryAndSeller p={p} t={t} className="[grid-area:d]" />
          </aside>

          <div className="flex min-w-0 flex-col gap-4 [grid-area:i] empty:hidden">
            {p.highlights.length > 0 ? (
              <section aria-labelledby="highlights">
                <h2 id="highlights" className="text-body-sm font-semibold text-ink">
                  {t("web.product.highlights")}
                </h2>
                <ul className="mt-1.5 list-disc space-y-1 pl-5 text-body-sm text-ink-2 marker:text-ink-3">
                  {p.highlights.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>

          <div className="grid min-w-0 gap-6 border-t border-line pt-5 [grid-area:x] xl:grid-cols-2 xl:gap-8">
            <section aria-labelledby="about">
              <h2 id="about" className="text-h3 font-semibold text-ink">
                {t("web.product.about")}
              </h2>
              <p className="max-w-prose mt-2 text-body text-pretty text-ink-2">{p.description}</p>
            </section>
            <section aria-labelledby="specs">
              <h2 id="specs" className="text-h3 font-semibold text-ink">
                {t("web.product.details")}
              </h2>
              <dl className="mt-3 divide-y divide-line border-y border-line text-body-sm">
                {specs.map(([k, v], i) => (
                  <div key={`${k}-${i}`} className="grid grid-cols-[minmax(7.5rem,38%)_1fr] gap-3 py-2">
                    <dt className="text-ink-3">{k}</dt>
                    <dd className="text-ink">{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
          </div>
        </div>

        {p.secondHand ? (
          <section aria-labelledby="condition" className={`${panel} p-4 sm:p-5`}>
            <h2 id="condition" className="flex items-center gap-2 text-h3 font-semibold text-ink">
              <SealWarning size={20} aria-hidden />{" "}
              {t("web.product.usedItem", { condition: t(`condition.${p.secondHand.condition}`) })}
            </h2>
            {p.secondHand.conditionNote ? (
              <p className="max-w-prose mt-2 text-body-sm text-ink-2">
                {p.secondHand.conditionNote}
              </p>
            ) : null}
            <dl className="max-w-md mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-body-sm text-ink-2">
              {p.secondHand.priceWhenNewPaise ? (
                <>
                  <dt>{t("web.product.priceWhenNew")}</dt>
                  <dd className="text-ink">{formatINR(p.secondHand.priceWhenNewPaise)}</dd>
                </>
              ) : null}
              {p.secondHand.usedAge ? (
                <>
                  <dt>{t("web.product.howOld")}</dt>
                  <dd className="text-ink">{p.secondHand.usedAge}</dd>
                </>
              ) : null}
              <dt>{t("web.product.billAndBox")}</dt>
              <dd className="text-ink">
                {p.secondHand.hasBillAndBox
                  ? t("web.product.included")
                  : t("web.product.notIncluded")}
              </dd>
              <dt>{t("web.product.warrantyLeft")}</dt>
              <dd className="text-ink">{p.secondHand.warrantyLeft || t("web.product.none")}</dd>
            </dl>
            <p className="mt-3 text-caption text-ink-3">
              {t("returns.secondHandRule", { days: SECOND_HAND_RETURN_DAYS })}{" "}
              {t("web.product.checkPhotos")}
            </p>
          </section>
        ) : null}

        <section
          id="reviews"
          aria-labelledby="reviews-h"
          className={`${panel} scroll-mt-36 p-4 sm:p-5`}
        >
          <h2 id="reviews-h" className="text-h3 font-semibold text-ink sm:text-h2">
            {t("web.reviews.title")}
          </h2>
          <div className="mt-4 grid gap-6 md:grid-cols-[17rem_1fr] md:gap-10">
            {/* No ratings yet: the empty line beside it says so; no dash and five grey stars. */}
            {p.ratingCount > 0 ? (
            <div>
              <p className="flex items-center gap-3">
                <span className="text-display font-semibold text-ink tabular-nums">
                  {p.ratingAvg.toFixed(1)}
                </span>
                <span className="flex flex-col">
                  <Stars value={Math.round(p.ratingAvg)} className="[&_.fill-ink]:fill-warning" />
                  <span className="mt-0.5 text-caption text-ink-2">
                    {t("web.reviews.count", { count: p.ratingCount })}
                  </span>
                </span>
              </p>
              {breakdown ? (
                <ul className="mt-4 space-y-1.5" aria-label={t("web.reviews.breakdown")}>
                  {[5, 4, 3, 2, 1].map((star) => {
                    const n = breakdown[star - 1] ?? 0;
                    const pct = total ? Math.round((n / total) * 100) : 0;
                    return (
                      <li
                        key={star}
                        className="grid grid-cols-[2.75rem_1fr_2.5rem] items-center gap-2 text-caption text-ink-2"
                      >
                        <span>{t("web.reviews.star", { star })}</span>
                        <span
                          className="h-2 overflow-hidden rounded-full bg-sunken"
                          aria-hidden="true"
                        >
                          <span
                            className="block h-full rounded-full bg-navy"
                            style={{ width: `${pct}%` }}
                          />
                        </span>
                        <span className="text-right tabular-nums">{pct}%</span>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              <p className="mt-4 text-caption text-ink-3">
                {t("web.reviews.onlyBuyers")}
              </p>
            </div>
            ) : null}
            {p.reviews.length > 0 ? (
              <ul className="divide-y divide-line">
                {p.reviews.map((rv) => (
                  <li key={rv.id} className="py-4 first:pt-0">
                    <div className="flex items-center gap-2.5">
                      <Avatar name={rv.authorName} size={32} />
                      <span className="text-body-sm font-medium text-ink">{rv.authorName}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <Stars value={rv.rating} className="[&_.fill-ink]:fill-warning" />
                      {rv.verified ? (
                        <span className="inline-flex items-center gap-1 text-caption font-medium text-success">
                          <SealCheck size={14} weight="fill" aria-hidden /> {t("web.reviews.verified")}
                        </span>
                      ) : null}
                      <span className="text-caption text-ink-3">
                        {formatDate(rv.createdAt)}
                        {rv.edited ? ` · ${t("web.reviews.edited")}` : ""}
                      </span>
                    </div>
                    <p className="max-w-prose mt-2 text-body text-ink-2">{rv.body}</p>
                    <ReviewPhotoStrip ids={rv.photos} author={rv.authorName} />
                    {rv.sellerReply ? (
                      <p className="max-w-prose mt-3 rounded-sm bg-canvas p-3 text-body-sm text-ink-2">
                        <span className="font-medium text-ink">
                          {t("web.reviews.replyFrom", { shop: p.store.name })}{" "}
                        </span>
                        {rv.sellerReply}
                      </p>
                    ) : null}
                    <ReportReview reviewId={rv.id} slug={p.slug} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className={cn("text-body text-ink-2", p.ratingCount === 0 && "md:col-span-full")}>
                {t("web.reviews.none")}
              </p>
            )}
          </div>
        </section>

        {related.length > 0 ? (
          <Shelf
            id="recommended"
            title={t("web.product.recommended")}
            note={t("web.product.recommendedNote", { title: p.title, place: place.label })}
            href={p.breadcrumbs.at(-1)?.href}
            bodyClassName="px-1.5 sm:px-3"
          >
            <ProductGrid
              items={related}
              wide
              className="xl:[&>li:nth-child(n+13)]:hidden max-md:[&>li:nth-child(n+7)]:hidden"
            />
          </Shelf>
        ) : null}

        {p.fromStore.length > 0 ? (
          <Shelf
            id="from-store"
            title={t("web.product.moreFromShop", { shop: shopName })}
            href={`/s/${p.store.slug}`}
            hrefLabel={t("web.product.visitShopLink")}
          >
            <ProductRail items={p.fromStore} />
          </Shelf>
        ) : null}

        <RecentlyViewed point={pointOf(place)} excludeId={p.id} />
        {/* Room for the phone buy bar at the very end of the page. */}
        <div aria-hidden="true" className="h-14 lg:hidden" />
      </div>
    </PageTransition>
  );
}

/** Delivery promise, returns and the seller's legal identity (Consumer Protection (E-Commerce) Rules). */
function DeliveryAndSeller({
  p,
  t,
  className,
}: {
  p: ProductDetail;
  t: Translate;
  className?: string;
}) {
  const shopName = p.store.isPlatformOwned ? "NEIKart" : p.store.name;
  return (
    <div className={`flex flex-col gap-3 ${className ?? ""}`}>
      <section
        aria-label={t("web.product.returnsAndPayment")}
        className="divide-y divide-line rounded-md ring-1 ring-line"
      >
        <div className="flex gap-3 p-3.5">
          <ArrowCounterClockwise size={20} aria-hidden className="mt-0.5 shrink-0 text-navy" />
          <p className="text-body-sm text-ink-2">
            {p.secondHand ? (
              <>
                <span className="font-semibold text-ink">{t("web.product.secondHandLead")}</span>{" "}
                {t("returns.secondHandRule", { days: SECOND_HAND_RETURN_DAYS })}
              </>
            ) : p.category.returnWindowDays > 0 ? (
              <>
                <span className="font-semibold text-ink">
                  {t("web.product.dayReturns", { days: p.category.returnWindowDays })}
                </span>{" "}
                {t("web.product.riderCollects")}
              </>
            ) : (
              <>
                <span className="font-semibold text-ink">{t("web.product.notReturnable")}</span>{" "}
                {t("web.product.replacementIfDamaged")}
              </>
            )}{" "}
            <Link href="/legal/returns" className="text-navy underline">
              {t("web.product.returnPolicy")}
            </Link>
          </p>
        </div>
        <div className="flex gap-3 p-3.5">
          <HandCoins size={20} aria-hidden className="mt-0.5 shrink-0 text-navy" />
          <p className="text-body-sm text-ink-2">
            {t("web.product.payNote")}
          </p>
        </div>
      </section>

      <section aria-labelledby="seller" className="rounded-md p-3.5 ring-1 ring-line">
        <h2 id="seller" className="sr-only">
          {t("web.product.soldBy")}
        </h2>
        <div className="flex items-start gap-3">
          <Avatar name={p.store.ownerName} size={40} />
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-1 text-caption text-ink-3">
              <span className="whitespace-nowrap">{t("web.product.soldBy")}</span>
              <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-success">
                · <SealCheck size={12} weight="fill" aria-hidden /> {t("web.product.verifiedShop")}
              </span>
            </p>
            <Link
              href={`/s/${p.store.slug}`}
              className="text-body-sm font-semibold text-ink hover:underline"
            >
              {shopName}
            </Link>
            <p className="flex flex-wrap items-center gap-x-1.5 text-caption text-ink-2">
              <RatingPill value={p.store.ratingAvg} count={p.store.ratingCount} className="h-5" />
              <span className="whitespace-nowrap">
                {p.store.locality}
                {distanceText(p.store.distanceM) ? ` · ${distanceText(p.store.distanceM)}` : ""}
              </span>
            </p>
          </div>
          <Link
            href={`/s/${p.store.slug}`}
            className={cn(buttonClass({ variant: "secondary", size: "sm" }), "shrink-0")}
            aria-label={t("web.product.visitShop", { shop: p.store.name })}
          >
            <Storefront size={16} aria-hidden /> {t("web.product.visit")}
          </Link>
        </div>
        {p.store.whatsappPhone ? (
          <a
            href={`https://wa.me/${p.store.whatsappPhone.replace(/[^0-9]/g, "")}?text=${encodeURIComponent(t("web.product.whatsappText", { shop: p.store.name, title: p.title }))}`}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-flex min-h-10 items-center gap-1.5 text-body-sm text-navy underline"
          >
            <WhatsappLogo size={16} aria-hidden /> {t("web.product.askWhatsapp")}
          </a>
        ) : null}
        <details className="group mt-2 border-t border-line pt-2">
          <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between text-caption font-medium text-ink-2 hover:text-ink">
            {t("web.product.sellerDetails")}
            <CaretDown
              size={14}
              aria-hidden
              className="transition-transform group-open:rotate-180"
            />
          </summary>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 pb-1 text-caption text-ink-2">
            <dt>{t("web.product.seller")}</dt>
            <dd className="text-ink">{p.store.sellerLegalName}</dd>
            <dt>{t("web.product.address")}</dt>
            <dd className="text-ink">{p.store.address}</dd>
            {p.store.gstin ? (
              <>
                <dt>GSTIN</dt>
                <dd className="font-mono text-ink">{p.store.gstin}</dd>
              </>
            ) : null}
            {p.store.msmeNo ? (
              <>
                <dt>Udyam</dt>
                <dd className="font-mono text-ink">{p.store.msmeNo}</dd>
              </>
            ) : null}
          </dl>
        </details>
      </section>
    </div>
  );
}
