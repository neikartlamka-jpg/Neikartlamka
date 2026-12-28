import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { Plus, SealPercent } from "@phosphor-icons/react/ssr";
import { OFFER_STATES, type OfferState } from "@toumun/contracts";
import { buttonClass } from "@toumun/ui-web";
import { DataTable, tableParams, type Row } from "@/components/data-table";
import { FieldHint } from "@/components/field-hint";
import { HelpLink } from "@/components/help-link";
import { OfferActions } from "@/components/marketing/offer-actions";
import { OfferPreview, offerTargetText } from "@/components/marketing/offer-bits";
import { discountText, OFFER_STATE, rangeText } from "@/components/marketing/units";
import { Chip, FilterTabs, PageHeader, withParams } from "@/components/ui";
import { money } from "@/lib/format";
import { routeHeader, routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: routeTitle("offers") };

const PATH = "/marketing/offers";

export default async function OffersPage({ searchParams }: PageProps<"/marketing/offers">) {
  await requirePermission("marketing.manage");
  const params = tableParams(await searchParams);
  const state = OFFER_STATES.find((s) => s === params.state);
  const { items, counts } = await (await userApi()).admin.offers({ state, q: params.q });

  const rows: Row[] = items.map((o) => ({
    id: o.id,
    href: `${PATH}/${o.id}`,
    label: o.title,
    cells: {
      offer: (
        <div className="flex min-w-0 items-center gap-3">
          <OfferPreview items={o.preview} total={o.productCount} target={o.target} />
          <div className="min-w-0">
            <Link
              href={`${PATH}/${o.id}`}
              className="line-clamp-1 font-medium text-ink hover:text-navy hover:underline"
            >
              {o.title}
            </Link>
            <p className="line-clamp-1 text-caption text-ink-3">{offerTargetText(o)}</p>
          </div>
        </div>
      ),
      discount: discountText(o.kind, o.value, o.maxDiscountPaise),
      dates: <span className="num text-ink-2">{rangeText(o.startsAt, o.endsAt)}</span>,
      units: <span className="num">{o.units.toLocaleString("en-IN")}</span>,
      cost: <span className="num">{money(o.discountPaise)}</span>,
      state: <Chip tone={OFFER_STATE[o.state].tone}>{OFFER_STATE[o.state].label}</Chip>,
      actions: <OfferActions id={o.id} title={o.title} state={o.state} />,
    },
  }));

  const tab = (t: OfferState | undefined) => ({
    href: withParams(PATH, { q: params.q }, { state: t }),
    label: t ? OFFER_STATE[t].label : ta("admin.orders.quick.all"),
    count: t ? counts[t] : undefined,
    current: state === t,
  });

  return (
    <>
      <PageHeader
        {...routeHeader("offers")}
        meta={<HelpLink article="special-offers" topic={routeTitle("offers")} />}
        actions={
          <Link href={`${PATH}/new`} className={buttonClass()}>
            <Plus size={18} aria-hidden />
            {ta("admin.offers.create")}
          </Link>
        }
      />
      <FieldHint className="-mt-3 mb-4">{ta("admin.offers.pageHint")}</FieldHint>
      <DataTable
        id="special-offers"
        caption={routeTitle("offers")}
        path={PATH}
        params={params}
        tabs={
          <FilterTabs
            label={ta("admin.offers.stateFilter")}
            tabs={[tab(undefined), ...OFFER_STATES.map(tab)]}
          />
        }
        search={{ placeholder: ta("admin.offers.searchPlaceholder") }}
        columns={[
          { key: "offer", header: ta("admin.offers.col.offer"), primary: true },
          { key: "discount", header: ta("admin.coupons.col.discount") },
          { key: "dates", header: ta("admin.offers.col.dates") },
          { key: "units", header: ta("admin.offers.col.units"), numeric: true },
          { key: "cost", header: ta("admin.offers.col.cost"), numeric: true },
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
                title: ta("admin.offers.empty.tabTitle", {
                  state: OFFER_STATE[state].label.toLowerCase(),
                }),
                body: ta("admin.offers.empty.tabBody"),
                icon: <SealPercent size={40} aria-hidden />,
              }
            : {
                title: ta("admin.offers.empty.title"),
                body: ta("admin.offers.empty.body"),
                icon: <SealPercent size={40} aria-hidden />,
                action: (
                  <Link href={`${PATH}/new`} className={buttonClass({ variant: "secondary" })}>
                    {ta("admin.offers.create")}
                  </Link>
                ),
              }
        }
      />
    </>
  );
}
