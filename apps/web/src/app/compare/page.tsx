import type { Metadata } from "next";
import Image from "@/components/img";
import Link from "@/components/link";
import { CaretRight } from "@phosphor-icons/react/ssr";
import { safe } from "@toumun/api-client";
import type { CompareItem } from "@toumun/contracts";
import { SECOND_HAND_RETURN_DAYS } from "@toumun/domain";
import { Badge, Price } from "@toumun/ui-web";
import { formatINR } from "@toumun/utils/money";
import { CardRating } from "@/components/product-card";
import { CompareFromDevice, CompareRemove } from "@/components/discovery/compare-actions";
import { api } from "@/lib/api";
import { getPlace, pointOf } from "@/lib/location";
import { getT } from "@/lib/prefs";
import { PageTransition } from "@/components/page-transition";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("web.compare.metaTitle"), robots: { index: false } };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const humanize = (k: string) => k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

type Row = { label: string; values: React.ReactNode[]; raw: string[] };

export default async function ComparePage({ searchParams }: PageProps<"/compare">) {
  const [sp, place, t] = await Promise.all([searchParams, getPlace(), getT()]);
  const ids = (typeof sp.ids === "string" ? sp.ids.split(",") : [])
    .filter((x) => UUID.test(x))
    .slice(0, 4);
  if (!ids.length) return <CompareFromDevice />;
  const { data } = await safe(api.catalog.compare({ ids, point: pointOf(place) }));
  const items = data?.items ?? [];
  if (!items.length) return <CompareFromDevice />;

  const attrKeys = [...new Set(items.flatMap((i) => Object.keys(i.attrs)))];
  const text = (f: (i: CompareItem) => string): Row["raw"] => items.map(f);
  const rows: Row[] = [
    {
      label: t("web.compare.price"),
      raw: text((i) => String(i.pricePaise)),
      values: items.map((i) => (
        <Price
          key={i.id}
          price={i.pricePaise}
          mrp={i.condition === "New" ? i.mrpPaise : i.pricePaise}
          size="md"
          offText={(pct) => t("web.card.percentOff", { pct })}
        />
      )),
    },
    {
      label: t("web.compare.rating"),
      raw: text((i) => `${i.ratingAvg}:${i.ratingCount}`),
      values: items.map((i) => <CardRating key={i.id} value={i.ratingAvg} count={i.ratingCount} />),
    },
    { label: t("web.compare.brand"), raw: text((i) => i.brand ?? "—"), values: items.map((i) => i.brand ?? "—") },
    { label: t("web.compare.condition"), raw: text((i) => i.condition), values: items.map((i) => i.condition) },
    {
      label: t("web.compare.availability"),
      raw: text((i) => String(i.inStock)),
      values: items.map((i) =>
        i.inStock ? t("web.product.inStock") : t("web.product.outOfStock"),
      ),
    },
    {
      label: t("web.compare.soldBy"),
      raw: text((i) => i.store.slug),
      values: items.map((i) => (
        <span key={i.id}>
          <Link href={`/s/${i.store.slug}`} className="font-medium text-navy hover:underline">
            {i.store.isPlatformOwned ? "NEIKart" : i.store.name}
          </Link>
          <span className="block text-caption text-ink-3">
            {i.store.locality}
            {i.store.ratingAvg > 0
              ? ` · ${t("web.compare.shopRated", { rating: i.store.ratingAvg.toFixed(1) })}`
              : ""}
          </span>
        </span>
      )),
    },
    {
      label: t("web.compare.delivery"),
      raw: text((i) => i.delivery.etaText),
      values: items.map((i) => i.delivery.etaText),
    },
    {
      label: t("web.compare.deliveryFee"),
      raw: text((i) => String(i.delivery.feePaise)),
      values: items.map((i) =>
        i.delivery.feePaise === 0 ? t("cart.free") : formatINR(i.delivery.feePaise),
      ),
    },
    {
      label: t("web.compare.returns"),
      raw: text((i) => (i.condition === "New" ? String(i.returnWindowDays) : "second-hand")),
      values: items.map((i) =>
        i.condition !== "New"
          ? t("returns.secondHandShort", { days: SECOND_HAND_RETURN_DAYS })
          : i.returnWindowDays > 0
            ? t("web.compare.dayReturns", { days: i.returnWindowDays })
            : t("web.compare.notReturnable"),
      ),
    },
    {
      label: t("web.compare.countryOfOrigin"),
      raw: text((i) => i.countryOfOrigin),
      values: items.map((i) => i.countryOfOrigin),
    },
    ...attrKeys.map((k) => ({
      label: humanize(k),
      raw: text((i) => i.attrs[k] ?? "—"),
      values: items.map((i) => i.attrs[k] ?? "—"),
    })),
    {
      label: t("web.compare.highlights"),
      raw: text((i) => i.highlights.join("|")),
      values: items.map((i) =>
        i.highlights.length ? (
          <ul key={i.id} className="list-disc space-y-0.5 pl-4">
            {i.highlights.map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ul>
        ) : (
          "—"
        ),
      ),
    },
  ];

  const panel = "rounded-md bg-surface shadow-e1 ring-1 ring-line/70";
  const cell = "border-b border-line px-3 py-3 align-top text-body-sm text-ink";
  const colW = "min-w-44 w-[calc((100%-9rem)/4)]";

  return (
    <PageTransition>
    <div className="container-page flex flex-col gap-2.5 pt-2.5 sm:gap-3 sm:pt-3">
      <nav aria-label={t("web.product.breadcrumb")}>
        <ol className="flex items-center gap-1 text-caption text-ink-2 sm:text-body-sm">
          <li>
            <Link href="/" className="hover:text-ink hover:underline">
              {t("nav.home")}
            </Link>
          </li>
          <li className="flex items-center gap-1">
            <CaretRight size={12} aria-hidden className="text-ink-3" />
            <span aria-current="page" className="text-ink">
              {t("web.compare.title")}
            </span>
          </li>
        </ol>
      </nav>
      <header className={`${panel} px-4 py-4 sm:px-5`}>
        <h1 className="text-h2 font-semibold text-ink sm:text-h1">
          {t("web.compare.heading", { count: items.length })}
        </h1>
        <p className="mt-1 text-body-sm text-ink-2">
          {data?.sameCategory
            ? t("web.compare.sameCategory", {
                category: items[0]!.category.name,
                place: place.label,
              })
            : t("web.compare.differentCategories")}
        </p>
      </header>

      <div className={`${panel} overflow-x-auto`}>
        <table className="w-full min-w-[36rem] border-separate border-spacing-0">
          <caption className="sr-only">{t("web.compare.caption")}</caption>
          <thead>
            <tr>
              <th
                scope="col"
                className={`${cell} sticky left-0 z-10 w-36 bg-surface text-left text-caption font-semibold text-ink-2`}
              >
                <span className="sr-only">{t("web.compare.feature")}</span>
              </th>
              {items.map((i) => (
                <th key={i.id} scope="col" className={`${cell} ${colW} font-normal text-left`}>
                  <div className="flex flex-col gap-2">
                    <Link href={`/p/${i.slug}`} className="group flex flex-col gap-2">
                      <span className="relative block aspect-square w-full max-w-40 overflow-hidden rounded-sm bg-canvas">
                        {i.image ? (
                          <Image
                            src={i.image.key}
                            alt={i.image.alt}
                            fill
                            sizes="160px"
                            className="object-cover"
                          />
                        ) : null}
                      </span>
                      <span className="line-clamp-2 text-body-sm font-medium text-ink group-hover:underline">
                        {i.title}
                      </span>
                    </Link>
                    {i.condition !== "New" ? (
                      <Badge className="self-start">{t("web.product.secondHand")}</Badge>
                    ) : null}
                    <CompareRemove id={i.id} title={i.title} />
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const differs = items.length > 1 && new Set(r.raw).size > 1;
              return (
                <tr key={r.label}>
                  <th
                    scope="row"
                    className={`${cell} sticky left-0 z-10 w-36 bg-surface text-left text-body-sm font-medium text-ink-2`}
                  >
                    {r.label}
                    {differs ? (
                      <span className="mt-1 block w-fit rounded-xs bg-warning-subtle px-1.5 py-0.5 text-caption font-medium text-warning">
                        {t("web.compare.differs")}
                      </span>
                    ) : null}
                  </th>
                  {r.values.map((v, idx) => (
                    <td key={items[idx]!.id} className={`${cell} ${colW}`}>
                      {v}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
    </PageTransition>
  );
}
