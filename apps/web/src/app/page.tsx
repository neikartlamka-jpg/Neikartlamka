import type { Metadata } from "next";
import {
  HomeView,
  SHOP_FILTERS,
  latestFirstPage,
  type ShopFilter,
} from "@/components/home/home-view";
import { PageTransition } from "@/components/page-transition";
import { api } from "@/lib/api";
import { getPlace, pointOf } from "@/lib/location";
import { getT } from "@/lib/prefs";
import { JsonLd, organizationLd } from "@/lib/seo";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    alternates: { canonical: "/" },
    openGraph: {
      type: "website",
      url: "/",
      siteName: "NEIKart",
      locale: "en_IN",
      title: t("web.home.ogTitle"),
    },
    twitter: { card: "summary_large_image" },
  };
}

/** The home page: blocks in the order the team published (Website → Homepage), drawn by HomeView. */
export default async function HomePage({ searchParams }: PageProps<"/">) {
  const [place, sp] = await Promise.all([getPlace(), searchParams]);
  const point = pointOf(place);
  const [home, latest] = await Promise.all([api.catalog.home({ point }), latestFirstPage(point)]);
  const filter: ShopFilter = SHOP_FILTERS.find((f) => f === sp.shops) ?? "nearest";

  return (
    <PageTransition>
      <JsonLd data={organizationLd()} />
      <HomeView home={home} latest={latest} place={place} point={point} filter={filter} />
    </PageTransition>
  );
}
