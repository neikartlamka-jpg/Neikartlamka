import type { Metadata } from "next";
import Link from "@/components/link";
import { CaretRight, SealCheck } from "@phosphor-icons/react/ssr";
import type { StoreCard } from "@toumun/contracts";
import { EmptyState, cn } from "@toumun/ui-web";
import { ShopCard } from "@/components/shop-card";
import { api } from "@/lib/api";
import { getPlace, pointOf } from "@/lib/location";
import { PageTransition } from "@/components/page-transition";
import { getT } from "@/lib/prefs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: t("footer.shopsNearYou"),
    description: t("web.shops.metaDescription"),
    alternates: { canonical: "/shops" },
  };
}

const FILTERS = [
  { key: "nearest", label: "web.shops.nearest" },
  { key: "fastest", label: "web.shops.fastest" },
  { key: "rating", label: "web.shops.rated" },
  { key: "free", label: "web.shops.freeDelivery" },
  { key: "open", label: "web.shops.openNow" },
] as const;
type Filter = (typeof FILTERS)[number]["key"];

const etaMinutes = (s: StoreCard) => Number(/^(\d+)/.exec(s.etaShort)?.[1] ?? 999);

function apply(shops: StoreCard[], f: Filter): StoreCard[] {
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

export default async function ShopsPage({ searchParams }: PageProps<"/shops">) {
  const [place, sp, t] = await Promise.all([getPlace(), searchParams, getT()]);
  const stores = await api.catalog.stores({ point: pointOf(place) });
  const filter = (FILTERS.find((f) => f.key === sp.sort)?.key ?? "nearest") as Filter;
  const shown = apply(stores, filter);
  const open = stores.filter((s) => s.isOpen).length;

  return (
    <PageTransition>
    <div className="container-page flex flex-col gap-3 pt-2.5 sm:pt-3">
      <nav aria-label={t("web.legal.breadcrumb")}>
        <ol className="flex items-center gap-1 text-caption text-ink-2 sm:text-body-sm">
          <li>
            <Link href="/" className="hover:text-ink hover:underline">
              {t("nav.home")}
            </Link>
          </li>
          <li className="flex items-center gap-1">
            <CaretRight size={12} aria-hidden className="text-ink-3" />
            <span aria-current="page" className="text-ink">
              {t("web.shops.crumb")}
            </span>
          </li>
        </ol>
      </nav>

      <header className="rounded-md bg-surface px-4 py-4 shadow-e1 ring-1 ring-line/70 sm:px-5">
        <h1 className="text-h2 font-semibold text-ink sm:text-h1">{t("web.shops.title", { place: place.label })}</h1>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-ink-2">
          <span className="tabular-nums">
            {t("web.shops.summary", { count: stores.length, pincode: place.pincode, open })}
          </span>
          <span className="inline-flex items-center gap-1 text-navy">
            <SealCheck size={16} weight="fill" aria-hidden /> {t("web.shops.verified")}
          </span>
        </p>
      </header>

      <div className="backdrop-blur sticky top-[54px] z-30 -mx-4 bg-canvas/95 px-4 py-2 md:-mx-6 md:px-6 lg:top-[109px] xl:-mx-8 xl:px-8">
        <nav aria-label={t("web.shops.filterLabel")} className="scrollbar-none overflow-x-auto">
          <ul className="flex items-center gap-1.5">
            <li className="mr-1 hidden shrink-0 text-body-sm text-ink-3 sm:block">{t("web.shops.show")}</li>
            {FILTERS.map((f) => {
              const active = f.key === filter;
              return (
                <li key={f.key} className="shrink-0">
                  <Link
                    href={f.key === "nearest" ? "/shops" : `/shops?sort=${f.key}`}
                    scroll={false}
                    aria-current={active ? "true" : undefined}
                    className={cn(
                      "inline-flex h-9 items-center rounded-full border px-3.5 text-body-sm font-medium transition-colors",
                      active
                        ? "border-navy bg-navy text-white"
                        : "border-line bg-surface text-ink hover:border-ink",
                    )}
                  >
                    {t(f.label)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>

      <section
        aria-label={t("web.shops.crumb")}
        className="rounded-md bg-surface p-3 shadow-e1 ring-1 ring-line/70 sm:p-5"
      >
        <p className="mb-3 text-caption text-ink-3 tabular-nums sm:text-body-sm" aria-live="polite">
          {t("web.shops.count", { count: shown.length })}
        </p>
        {shown.length > 0 ? (
          <ul className="grid grid-cols-2 gap-x-2.5 gap-y-5 sm:gap-x-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {shown.map((s, i) => (
              <li key={s.id} className="flex">
                <ShopCard s={s} priority={i < 4} className="w-full" />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            title={t("web.shops.emptyTitle")}
            body={t("web.shops.emptyBody")}
            action={
              <Link
                href="/shops"
                className="inline-flex h-11 items-center rounded-sm px-3 text-body-sm font-semibold text-navy hover:bg-navy-subtle"
              >
                {t("web.shops.showAll")}
              </Link>
            }
            className="py-10"
          />
        )}
      </section>
    </div>
    </PageTransition>
  );
}
