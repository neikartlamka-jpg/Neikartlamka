import type { Metadata } from "next";
import Image from "@/components/img";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import {
  CaretDown,
  CaretRight,
  Clock,
  HandCoins,
  MapPin,
  Phone,
  SealCheck,
  SealPercent,
  WhatsappLogo,
} from "@phosphor-icons/react/ssr";
import { safe } from "@toumun/api-client";
import { Avatar, cn } from "@toumun/ui-web";
import { mediaSrc } from "@/lib/media";
import { formatINR } from "@toumun/utils/money";
import { formatPhone } from "@toumun/utils/phone";
import { RatingPill } from "@/components/rating-pill";
import { ShopMenu } from "@/components/shop-menu";
import { api } from "@/lib/api";
import { distanceText } from "@/lib/format";
import { getPlace, pointOf } from "@/lib/location";
import { getT } from "@/lib/prefs";
import type { Translate } from "@toumun/i18n";
import { PageTransition } from "@/components/page-transition";
import { SelvedgeStripe } from "@toumun/ui-web";
import { JsonLd, absoluteUrl, breadcrumbLd, shopLd } from "@/lib/seo";

const load = cache(async (slug: string) => {
  const place = await getPlace();
  const { data, error } = await safe(api.catalog.store({ slug, point: pointOf(place) }));
  return error ? null : data;
});

export async function generateMetadata({ params }: PageProps<"/s/[slug]">): Promise<Metadata> {
  const [d, t] = await Promise.all([params.then(({ slug }) => load(slug)), getT()]);
  if (!d) return { title: t("web.shop.notFound") };
  const description =
    d.store.tagline ?? t("web.shop.metaDescription", { name: d.store.name, locality: d.store.locality });
  const url = absoluteUrl(`/s/${d.store.slug}`);
  return {
    title: d.store.name,
    description,
    alternates: { canonical: url },
    openGraph: { type: "website", url, title: d.store.name, description, siteName: "NEIKart", locale: "en_IN" },
    twitter: { card: "summary_large_image" },
  };
}

type Store = NonNullable<Awaited<ReturnType<typeof load>>>["store"];

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

const waLink = (s: Store, t: Translate) =>
  s.whatsappPhone
    ? `https://wa.me/${s.whatsappPhone.replace(/[^0-9]/g, "")}?text=${encodeURIComponent(t("web.shop.whatsappText", { shop: s.name }))}`
    : null;

/** Address, phone, hours and the legal seller: shown in the side column on desktop, folded away on phones. */
function ShopFacts({ s, t }: { s: Store; t: Translate }) {
  const today = DAYS[(new Date().getDay() + 6) % 7];
  return (
    <dl className="flex flex-col gap-3.5 text-body-sm">
      <div className="flex gap-2.5">
        <dt>
          <MapPin size={18} aria-label={t("web.shop.address")} className="mt-0.5 text-ink-3" />
        </dt>
        <dd className="text-ink-2">{s.address}</dd>
      </div>
      <div className="flex gap-2.5">
        <dt>
          <Phone size={18} aria-label={t("web.shop.phone")} className="mt-0.5 text-ink-3" />
        </dt>
        <dd>
          <a
            href={`tel:${s.phone}`}
            className="text-ink tabular-nums underline-offset-2 hover:underline"
          >
            {formatPhone(s.phone)}
          </a>
        </dd>
      </div>
      {s.hours ? (
        <div className="flex gap-2.5">
          <dt>
            <Clock size={18} aria-label={t("web.shop.hours")} className="mt-0.5 text-ink-3" />
          </dt>
          <dd className="flex-1">
            <p className={cn("font-semibold", s.isOpen ? "text-success" : "text-ink")}>
              {s.isOpen ? t("web.shop.openNow") : t("web.shop.closedNow")}
            </p>
            <ul className="mt-1 space-y-0.5 text-caption text-ink-2">
              {DAYS.map((day) => {
                const h = s.hours?.[day];
                return (
                  <li
                    key={day}
                    className={cn(
                      "flex justify-between gap-4",
                      day === today && "font-semibold text-ink",
                    )}
                  >
                    <span>{t(`web.shop.day.${day}`)}</span>
                    <span className="tabular-nums">{h ? `${h[0]}–${h[1]}` : t("web.shop.closed")}</span>
                  </li>
                );
              })}
            </ul>
          </dd>
        </div>
      ) : null}
      <div className="flex gap-2.5 border-t border-line pt-3.5">
        <dt>
          <SealCheck size={18} aria-label={t("web.shop.seller")} className="mt-0.5 text-navy" />
        </dt>
        <dd className="text-caption text-ink-2">
          <p className="font-semibold text-ink">{t("web.shop.verifiedSeller")}</p>
          <p className="mt-0.5">{s.sellerLegalName}</p>
          {s.gstin ? <p className="font-mono mt-0.5">{t("web.shop.gstin", { gstin: s.gstin })}</p> : null}
          <p className="mt-1 text-ink-3">{t("web.shop.visited")}</p>
        </dd>
      </div>
    </dl>
  );
}

export default async function StorePage({ params }: PageProps<"/s/[slug]">) {
  const { slug } = await params;
  const [d, t] = await Promise.all([load(slug), getT()]);
  if (!d) notFound();
  const s = d.store;
  const dist = distanceText(s.distanceM);
  const wa = waLink(s, t);
  const itemCount = d.sections.reduce((n, sec) => n + sec.items.length, 0);
  // Cover: what the shop sells (best-seller photos), falling back to its cover image.
  const fromItems = d.sections.flatMap((sec) =>
    sec.items.flatMap((p) => (p.image ? [p.image] : [])),
  );
  const covers = (s.previews.length ? s.previews : s.coverImage ? [s.coverImage] : fromItems)
    .filter((c, n, all) => all.findIndex((x) => x.key === c.key) === n)
    .slice(0, 3);
  const fee = s.deliveryFeePaise === 0 ? t("cart.free") : formatINR(s.deliveryFeePaise);
  const offer =
    s.deliveryFeePaise === 0
      ? t("web.shop.freeDeliveryAll")
      : s.freeDeliveryAbovePaise
        ? t("web.shop.freeDeliveryAbove", { amount: formatINR(s.freeDeliveryAbovePaise) })
        : null;

  const stats = [
    {
      value: <RatingPill value={s.ratingAvg} count={s.ratingCount} />,
      label: s.ratingCount ? t("web.shop.ratings", { count: s.ratingCount }) : t("web.shop.noRatings"),
    },
    { value: s.etaShort, label: t("web.shop.deliveryTime") },
    { value: fee, label: t("web.shop.deliveryFee") },
    { value: String(itemCount), label: t("web.shop.items") },
  ];

  return (
    <PageTransition>
      <JsonLd
        data={[
          shopLd(s),
          breadcrumbLd([
            { name: t("web.shop.shops"), href: "/shops" },
            { name: s.name, href: `/s/${s.slug}` },
          ]),
        ]}
      />
    <div className="container-page pt-2.5 sm:pt-3">
      <nav aria-label={t("web.product.breadcrumb")} className="mb-2.5 scrollbar-none overflow-x-auto">
        <ol className="flex items-center gap-1 text-caption whitespace-nowrap text-ink-2 sm:text-body-sm">
          <li>
            <Link href="/" className="hover:text-ink hover:underline">
              {t("nav.home")}
            </Link>
          </li>
          <li className="flex items-center gap-1">
            <CaretRight size={12} aria-hidden className="text-ink-3" />
            <Link href="/shops" className="hover:text-ink hover:underline">
              {t("web.shop.shops")}
            </Link>
          </li>
          <li className="flex items-center gap-1">
            <CaretRight size={12} aria-hidden className="text-ink-3" />
            <span aria-current="page" className="text-ink">
              {s.name}
            </span>
          </li>
        </ol>
      </nav>

      <header className="overflow-hidden rounded-md bg-surface shadow-e1 ring-1 ring-line/70">
        <div className="relative h-24 bg-loom sm:h-36">
          {covers.length ? (
            <div className="absolute inset-0 flex">
              {covers.map((c, i) => (
                <div key={c.key} className="relative flex-1">
                  <Image
                    src={c.key}
                    alt=""
                    fill
                    priority={i === 0}
                    sizes="(min-width: 80rem) 420px, 34vw"
                    className="object-cover"
                  />
                </div>
              ))}
            </div>
          ) : null}
          <div className="absolute inset-0 bg-linear-to-t from-ink/45 via-ink/5 to-transparent" />
          {!s.isOpen ? (
            <span className="absolute top-3 right-3 rounded-xs bg-surface px-2 py-0.5 text-caption font-semibold text-ink">
              {t("web.shop.closedOrderLater")}
            </span>
          ) : null}
        </div>
        <SelvedgeStripe height={4} />
        <div className="px-4 pb-4 sm:px-6 sm:pb-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex min-w-0 items-end gap-3 sm:gap-4">
              <Avatar
                name={s.ownerName}
                src={mediaSrc(s.logoImage?.key)}
                size={72}
                className="-mt-9 border-4 border-surface sm:-mt-10"
              />
              <div className="min-w-0 pt-2">
                <h1 className="text-h2 font-semibold text-balance text-ink sm:text-h1">{s.name}</h1>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-caption text-ink-2 sm:text-body-sm">
                  <span className="inline-flex items-center gap-1 font-medium text-navy">
                    <SealCheck size={15} weight="fill" aria-hidden /> {t("web.shop.verifiedSeller")}
                  </span>
                  <span aria-hidden="true" className="text-line">
                    |
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className={cn("size-2 rounded-full", s.isOpen ? "bg-success" : "bg-disabled")}
                    />
                    {s.isOpen ? t("web.shop.openNow") : t("web.shop.closedNow")}
                  </span>
                  <span aria-hidden="true" className="text-line">
                    |
                  </span>
                  <span>
                    {s.sinceYear ? `${t("web.shop.since", { year: s.sinceYear })} · ` : ""}
                    {s.locality}
                    {dist ? ` · ${t("web.shop.away", { distance: dist })}` : ""}
                  </span>
                </p>
              </div>
            </div>
            <div className="flex shrink-0 gap-2">
              {wa ? (
                <a
                  href={wa}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-11 items-center gap-1.5 rounded-sm bg-navy px-3.5 text-body-sm font-medium text-white transition-[background-color,transform] duration-100 hover:bg-navy-pressed active:scale-[0.97] lg:h-10"
                >
                  <WhatsappLogo size={18} aria-hidden />{" "}
                  {t("web.shop.whatsappOwner", { name: s.ownerName.split(" ")[0] ?? s.ownerName })}
                </a>
              ) : null}
              <a
                href={`tel:${s.phone}`}
                className="inline-flex h-11 items-center gap-1.5 rounded-sm border border-control px-3.5 text-body-sm font-medium text-ink hover:border-ink hover:bg-sunken lg:h-10"
              >
                <Phone size={18} aria-hidden /> {t("web.shop.call")}
              </a>
            </div>
          </div>

          {s.tagline ? (
            <p className="max-w-prose mt-3 text-body-sm text-ink-2 sm:text-body">{s.tagline}</p>
          ) : null}

          <dl className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-sm bg-line ring-1 ring-line sm:grid-cols-4">
            {stats.map((st) => (
              <div
                key={st.label}
                className="flex flex-col items-start gap-1 bg-surface px-3 py-2.5 sm:px-4"
              >
                <dt className="order-2 text-caption text-ink-3">{st.label}</dt>
                <dd className="order-1 text-body-sm font-semibold text-ink tabular-nums sm:text-body">
                  {st.value}
                </dd>
              </div>
            ))}
          </dl>

          <ul className="mt-3 flex flex-wrap gap-1.5">
            {offer ? (
              <li className="inline-flex h-8 items-center gap-1.5 rounded-xs bg-navy-subtle px-2.5 text-caption font-medium text-navy sm:text-body-sm">
                <SealPercent size={16} weight="fill" aria-hidden /> {offer}
              </li>
            ) : null}
            <li className="inline-flex h-8 items-center gap-1.5 rounded-xs bg-sunken px-2.5 text-caption font-medium text-ink-2 sm:text-body-sm">
              <HandCoins size={16} aria-hidden /> {t("web.shop.cod")}
            </li>
          </ul>

          {s.story ? (
            <figure className="story-reveal mt-4 rounded-sm bg-thread-subtle/60 px-4 py-4 sm:px-5">
              <blockquote className="max-w-prose text-body leading-relaxed text-pretty text-ink italic sm:text-h3 sm:leading-snug sm:font-normal">
                “{s.story}”
              </blockquote>
              <figcaption className="mt-2 text-body-sm text-ink-2">
                {s.ownerName}, {s.name}
              </figcaption>
            </figure>
          ) : null}
          <details className="group border-t border-line pt-1 lg:hidden">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-body-sm font-medium text-ink [&::-webkit-details-marker]:hidden">
              <span className="inline-flex items-center gap-2">
                <Clock size={18} aria-hidden /> {t("web.shop.factsToggle")}
              </span>
              <CaretDown
                size={16}
                aria-hidden
                className="transition-transform group-open:rotate-180"
              />
            </summary>
            <div className="mt-2 pb-1">
              <ShopFacts s={s} t={t} />
            </div>
          </details>
        </div>
      </header>

      <div className="mt-3">
        <ShopMenu
          sections={d.sections}
          shopName={s.name}
          aside={
            <section
              aria-label={t("web.shop.details")}
              className="rounded-md bg-surface p-4 shadow-e1 ring-1 ring-line/70"
            >
              <ShopFacts s={s} t={t} />
            </section>
          }
        />
      </div>
    </div>
    </PageTransition>
  );
}
