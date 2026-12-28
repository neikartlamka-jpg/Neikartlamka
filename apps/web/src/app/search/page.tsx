import type { Metadata } from "next";
import Link from "@/components/link";
import { Listing } from "@/components/listing";
import { api } from "@/lib/api";
import { parseListing } from "@/lib/listing";
import { getPlace, pointOf } from "@/lib/location";
import { PageTransition } from "@/components/page-transition";
import { getT } from "@/lib/prefs";
import { richText } from "@/lib/rich-text";

export async function generateMetadata({ searchParams }: PageProps<"/search">): Promise<Metadata> {
  const [{ q }, t] = await Promise.all([searchParams, getT()]);
  return {
    title:
      typeof q === "string" && q
        ? t("web.search.quoted", { query: q.slice(0, 60) })
        : t("web.search.allProducts"),
    robots: { index: false },
  };
}

export default async function SearchPage({ searchParams }: PageProps<"/search">) {
  const [sp, place, t] = await Promise.all([searchParams, getPlace(), getT()]);
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const f = parseListing(sp);
  const data = await api.catalog.search({
    q,
    point: pointOf(place),
    sort: f.sort,
    filters: f.filters,
    cursor: f.cursor,
    limit: 24,
  });

  return (
    <PageTransition>
      <Listing
        base="/search"
        sp={sp}
        hidden={q ? { q } : {}}
        count={{ q, point: pointOf(place) }}
        facets={data.facets}
        page={data.page}
        title={
          <>
            <nav aria-label={t("web.browse.breadcrumb")}>
              <ol className="flex items-center gap-1 text-caption text-ink-2 sm:text-body-sm">
                <li>
                  <Link href="/" className="hover:text-ink hover:underline">
                    {t("nav.home")}
                  </Link>
                </li>
                <li aria-hidden="true">/</li>
                <li className="text-ink-3">{q ? t("nav.search") : t("web.search.allProducts")}</li>
              </ol>
            </nav>
            <h1 className="text-h2 font-semibold text-ink sm:text-h1">
              {q ? (
                t("web.search.resultsFor", { query: q })
              ) : f.brands.length === 1 &&
                data.facets.brands.some((b) => b.slug === f.brands[0]) ? (
                data.facets.brands.find((b) => b.slug === f.brands[0])!.name
              ) : sp.sort === "newest" ? (
                t("web.browse.latestProducts")
              ) : (
                t("web.search.allProducts")
              )}
            </h1>
          </>
        }
        intro={
          <p className="text-body-sm text-ink-2">
            {t("web.search.deliverTo", { place: place.label, pincode: place.pincode })}
          </p>
        }
        empty={
          data.didYouMean ? (
            <p className="text-center text-body text-ink-2">
              {richText(t("web.search.didYouMean"), {
                word: (
                  <Link
                    href={`/search?q=${encodeURIComponent(data.didYouMean)}`}
                    className="font-medium text-ink underline"
                  >
                    {data.didYouMean}
                  </Link>
                ),
              })}
            </p>
          ) : (
            t("web.search.emptyBody")
          )
        }
      />
    </PageTransition>
  );
}
