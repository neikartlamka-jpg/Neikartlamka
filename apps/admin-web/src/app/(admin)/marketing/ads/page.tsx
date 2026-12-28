import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { Megaphone, Plus } from "@phosphor-icons/react/ssr";
import { AD_STATES, type AdState } from "@toumun/contracts";
import { buttonClass } from "@toumun/ui-web";
import { DataTable, tableParams, type Row } from "@/components/data-table";
import { FieldHint } from "@/components/field-hint";
import { HelpLink } from "@/components/help-link";
import { AdActions } from "@/components/marketing/ad-actions";
import {
  AD_KIND_LABEL,
  AD_PLACEMENT_LABEL,
  AD_STATE,
  clickRate,
  rangeText,
} from "@/components/marketing/units";
import { Chip, FilterTabs, PageHeader, Thumb, withParams } from "@/components/ui";
import { money } from "@/lib/format";
import { routeHeader, routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: routeTitle("ads") };

const PATH = "/marketing/ads";

export default async function AdsPage({ searchParams }: PageProps<"/marketing/ads">) {
  await requirePermission("marketing.manage");
  const params = tableParams(await searchParams);
  const state = AD_STATES.find((s) => s === params.state);
  const { items, counts } = await (await userApi()).admin.ads({ state });

  const rows: Row[] = items.map((a) => ({
    id: a.id,
    href: `${PATH}/${a.id}`,
    label: a.title,
    cells: {
      ad: (
        <div className="flex min-w-0 items-center gap-3">
          <Thumb imageKey={a.imageKey} size={44} />
          <div className="min-w-0">
            <Link
              href={`${PATH}/${a.id}`}
              className="line-clamp-1 font-medium text-ink hover:text-navy hover:underline"
            >
              {a.title}
            </Link>
            <p className="line-clamp-1 text-caption text-ink-3">
              {AD_KIND_LABEL[a.kind]} · {a.subject}
            </p>
          </div>
        </div>
      ),
      placement: <span className="text-ink-2">{AD_PLACEMENT_LABEL[a.placement]}</span>,
      dates: <span className="num text-ink-2">{rangeText(a.startsAt, a.endsAt)}</span>,
      price: <span className="num">{money(a.pricePaise)}</span>,
      views: <span className="num">{a.views.toLocaleString("en-IN")}</span>,
      clicks: <span className="num">{a.clicks.toLocaleString("en-IN")}</span>,
      rate: <span className="num">{clickRate(a.views, a.clicks)}</span>,
      state: <Chip tone={AD_STATE[a.state].tone}>{AD_STATE[a.state].label}</Chip>,
      actions: <AdActions id={a.id} title={a.title} state={a.state} />,
    },
  }));

  const tab = (t: AdState | undefined) => ({
    href: withParams(PATH, {}, { state: t }),
    label: t ? AD_STATE[t].label : ta("admin.orders.quick.all"),
    count: t ? counts[t] : undefined,
    current: state === t,
  });

  return (
    <>
      <PageHeader
        {...routeHeader("ads")}
        meta={<HelpLink article="advertisements" topic={routeTitle("ads")} />}
        actions={
          <Link href={`${PATH}/new`} className={buttonClass()}>
            <Plus size={18} aria-hidden />
            {ta("admin.ads.create")}
          </Link>
        }
      />
      <FieldHint className="-mt-3 mb-4">{ta("admin.ads.sponsoredNote")}</FieldHint>
      <DataTable
        id="ads"
        caption={routeTitle("ads")}
        path={PATH}
        params={params}
        tabs={
          <FilterTabs
            label={ta("admin.ads.stateFilter")}
            tabs={[tab(undefined), ...AD_STATES.map(tab)]}
          />
        }
        columns={[
          { key: "ad", header: ta("admin.ads.col.ad"), primary: true },
          { key: "placement", header: ta("admin.ads.col.placement") },
          { key: "dates", header: ta("admin.offers.col.dates") },
          { key: "price", header: ta("admin.ads.col.price"), numeric: true },
          { key: "views", header: ta("admin.ads.col.views"), numeric: true },
          { key: "clicks", header: ta("admin.ads.col.clicks"), numeric: true },
          { key: "rate", header: ta("admin.ads.col.rate"), numeric: true },
          { key: "state", header: ta("admin.coupons.col.state") },
          {
            key: "actions",
            header: ta("admin.marketing.col.actions"),
            card: "full",
            hideable: false,
            srOnlyHeader: true,
          },
        ]}
        rows={rows}
        empty={
          state
            ? {
                title: ta("admin.ads.empty.tabTitle", {
                  state: AD_STATE[state].label.toLowerCase(),
                }),
                body: ta("admin.ads.empty.tabBody"),
                icon: <Megaphone size={40} aria-hidden />,
              }
            : {
                title: ta("admin.ads.empty.title"),
                body: ta("admin.ads.empty.body"),
                icon: <Megaphone size={40} aria-hidden />,
                action: (
                  <Link href={`${PATH}/new`} className={buttonClass({ variant: "secondary" })}>
                    {ta("admin.ads.create")}
                  </Link>
                ),
              }
        }
      />
    </>
  );
}
