import type { Metadata } from "next";
import { Eye, Warning } from "@phosphor-icons/react/ssr";
import {
  HomeView,
  SHOP_FILTERS,
  latestFirstPage,
  type ShopFilter,
} from "@/components/home/home-view";
import { api } from "@/lib/api";
import { getPlace, pointOf } from "@/lib/location";
import { getT } from "@/lib/prefs";

export const metadata: Metadata = {
  title: "Homepage preview",
  robots: { index: false, follow: false },
  // The preview link carries a short-lived token: never pass it on to other sites.
  referrer: "no-referrer",
};

/**
 * The saved homepage draft, for the admin panel's phone and desktop preview (Website → Homepage). Needs the signed
 * link the admin panel makes (30 minutes); without a valid one it shows the live homepage and says so. This is the
 * only page the admin panel may show in a frame (proxy.ts).
 */
export default async function HomePreviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [place, sp, t] = await Promise.all([getPlace(), searchParams, getT()]);
  const token = typeof sp.token === "string" ? sp.token.slice(0, 400) : "";
  const point = pointOf(place);
  const [home, latest] = await Promise.all([
    api.catalog.home({ point, preview: token || "-" }),
    latestFirstPage(point),
  ]);
  const filter: ShopFilter = SHOP_FILTERS.find((f) => f === sp.shops) ?? "nearest";
  const ok = home.preview === "ok";

  return (
    <>
      <div className="container-page pt-2.5 sm:pt-3">
        <p
          role="status"
          className={
            ok
              ? "flex items-start gap-2 rounded-md bg-navy-subtle px-3 py-2.5 text-body-sm font-medium text-navy ring-1 ring-navy/20"
              : "flex items-start gap-2 rounded-md bg-warning-subtle px-3 py-2.5 text-body-sm font-medium text-ink ring-1 ring-warning/40"
          }
        >
          {ok ? (
            <Eye size={18} weight="bold" aria-hidden className="mt-0.5 shrink-0" />
          ) : (
            <Warning size={18} weight="bold" aria-hidden className="mt-0.5 shrink-0" />
          )}
          {ok ? t("web.home.previewBanner") : t("web.home.previewExpired")}
        </p>
      </div>
      <HomeView home={home} latest={latest} place={place} point={point} filter={filter} />
    </>
  );
}
