import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { Info, Images, Plus } from "@phosphor-icons/react/ssr";
import { BANNER_STATES, HOME_BANNERS_MAX, type BannerState } from "@toumun/contracts";
import { buttonClass } from "@toumun/ui-web";
import { HelpLink } from "@/components/help-link";
import { Empty, FilterTabs, PageHeader, withParams } from "@/components/ui";
import { BannerList } from "@/components/website/banner-list";
import { BANNER_STATE } from "@/components/website/banner-state";
import { routeHeader, routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: routeTitle("banners") };

export default async function BannersPage({ searchParams }: PageProps<"/website/banners">) {
  await requirePermission("marketing.manage");
  const sp = await searchParams;
  const state: BannerState = BANNER_STATES.find((s) => s === sp.state) ?? "live";
  const api = await userApi();
  const orderTab = state === "live" || state === "scheduled";
  const [r, live, scheduled] = await Promise.all([
    api.admin.banners({ state }),
    orderTab ? api.admin.banners({ state: "live" }) : null,
    orderTab ? api.admin.banners({ state: "scheduled" }) : null,
  ]);
  // The full show order (live and scheduled together), so reordering one tab keeps the other's places.
  const orderable =
    live && scheduled ? [...live.items, ...scheduled.items].sort((a, b) => a.sort - b.sort) : null;
  const items = orderTab ? [...r.items].sort((a, b) => a.sort - b.sort) : r.items;
  const liveCount = r.counts.live ?? 0;

  return (
    <>
      <PageHeader
        {...routeHeader("banners")}
        meta={<HelpLink article="home-banners" topic={routeTitle("banners")} />}
        actions={
          <Link href="/website/banners/new" className={buttonClass()}>
            <Plus size={18} weight="bold" aria-hidden />
            {ta("admin.banners.new")}
          </Link>
        }
      />
      <div className="min-w-0 rounded-md border border-line bg-surface">
        <div className="px-4 pt-1">
          <FilterTabs
            label={ta("admin.banners.stateFilter")}
            tabs={BANNER_STATES.map((s) => ({
              href: withParams("/website/banners", {}, { state: s === "live" ? undefined : s }),
              label: BANNER_STATE[s].label,
              count: r.counts[s] ?? 0,
              current: s === state,
            }))}
          />
        </div>
        <p className="flex items-start gap-2 border-b border-line px-4 py-2.5 text-caption text-ink-3">
          <Info size={14} aria-hidden className="mt-px shrink-0" />
          <span>
            {ta("admin.banners.maxNote", { max: HOME_BANNERS_MAX })}{" "}
            {orderTab && items.length > 1 ? ta("admin.banners.orderNote") : null}
          </span>
        </p>
        {state === "live" && liveCount > HOME_BANNERS_MAX ? (
          <p
            role="status"
            className="border-b border-line bg-warning-subtle px-4 py-2.5 text-body-sm text-warning"
          >
            {ta("admin.banners.tooMany", { count: liveCount, max: HOME_BANNERS_MAX })}
          </p>
        ) : null}
        {items.length === 0 ? (
          <Empty
            icon={<Images size={40} aria-hidden />}
            title={ta(`admin.banners.empty.${state}`)}
            body={ta(`admin.banners.emptyBody.${state}`)}
            action={
              state === "live" ? (
                <Link href="/website/banners/new" className={buttonClass({ variant: "secondary" })}>
                  {ta("admin.banners.new")}
                </Link>
              ) : undefined
            }
          />
        ) : (
          <BannerList items={items} orderable={orderable} />
        )}
      </div>
    </>
  );
}
