import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { Plus, Ticket } from "@phosphor-icons/react/ssr";
import { COUPON_STATES, type CouponState } from "@toumun/contracts";
import { buttonClass } from "@toumun/ui-web";
import { DataTable, tableParams, type Row } from "@/components/data-table";
import { FieldHint } from "@/components/field-hint";
import { HelpLink } from "@/components/help-link";
import { CouponActions } from "@/components/marketing/coupon-actions";
import {
  COUPON_STATE,
  couponScopeText,
  discountText,
  fundedByText,
  rangeText,
} from "@/components/marketing/units";
import { Chip, FilterTabs, PageHeader, withParams } from "@/components/ui";
import { money } from "@/lib/format";
import { routeHeader, routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: routeTitle("coupons") };

const PATH = "/marketing/coupons";

export default async function CouponsPage({ searchParams }: PageProps<"/marketing/coupons">) {
  await requirePermission("marketing.manage");
  const params = tableParams(await searchParams);
  const state = COUPON_STATES.find((s) => s === params.state);
  const { items, counts } = await (await userApi()).admin.coupons({ state, q: params.q });

  const rows: Row[] = items.map((c) => ({
    id: c.id,
    href: `${PATH}/${c.id}`,
    label: c.code,
    cells: {
      code: (
        <div className="min-w-0">
          <Link
            href={`${PATH}/${c.id}`}
            className="font-mono tracking-wide font-semibold text-ink hover:text-navy hover:underline"
          >
            {c.code}
          </Link>
          <p className="line-clamp-1 text-caption text-ink-3">{c.title}</p>
        </div>
      ),
      discount: (
        <div>
          <p className="text-ink">{discountText(c.type, c.value, c.maxDiscountPaise)}</p>
          {c.minOrderPaise > 0 ? (
            <p className="text-caption text-ink-3">
              {ta("admin.coupons.minOrderShort", { amount: money(c.minOrderPaise) })}
            </p>
          ) : null}
        </div>
      ),
      scope: <span className="text-ink-2">{couponScopeText(c)}</span>,
      paidBy: <span className="text-ink-2">{fundedByText(c.fundedBy)}</span>,
      uses: (
        <span className="num">
          {c.limitTotal
            ? ta("admin.coupons.usesOf", {
                used: c.uses.toLocaleString("en-IN"),
                limit: c.limitTotal.toLocaleString("en-IN"),
              })
            : c.uses.toLocaleString("en-IN")}
        </span>
      ),
      given: <span className="num">{money(c.discountPaise)}</span>,
      valid: <span className="num text-ink-2">{rangeText(c.validFrom, c.validTo)}</span>,
      state: <Chip tone={COUPON_STATE[c.state].tone}>{COUPON_STATE[c.state].label}</Chip>,
      actions: <CouponActions id={c.id} code={c.code} state={c.state} />,
    },
  }));

  const tab = (t: CouponState | undefined) => ({
    href: withParams(PATH, { q: params.q }, { state: t }),
    label: t ? COUPON_STATE[t].label : ta("admin.orders.quick.all"),
    count: t ? counts[t] : undefined,
    current: state === t,
  });

  return (
    <>
      <PageHeader
        {...routeHeader("coupons")}
        meta={<HelpLink article="coupons" topic={routeTitle("coupons")} />}
        actions={
          <Link href={`${PATH}/new`} className={buttonClass()}>
            <Plus size={18} aria-hidden />
            {ta("admin.coupons.create")}
          </Link>
        }
      />
      <FieldHint className="-mt-3 mb-4">{ta("admin.coupons.checkoutOnly")}</FieldHint>
      <DataTable
        id="coupons"
        caption={routeTitle("coupons")}
        path={PATH}
        params={params}
        tabs={
          <FilterTabs
            label={ta("admin.coupons.stateFilter")}
            tabs={[tab(undefined), ...COUPON_STATES.map(tab)]}
          />
        }
        search={{ placeholder: ta("admin.coupons.searchPlaceholder") }}
        columns={[
          { key: "code", header: ta("admin.coupons.col.code"), primary: true },
          { key: "discount", header: ta("admin.coupons.col.discount") },
          { key: "scope", header: ta("admin.coupons.col.scope") },
          { key: "paidBy", header: ta("admin.coupons.col.paidBy"), hidden: false },
          { key: "uses", header: ta("admin.coupons.col.uses"), numeric: true },
          { key: "given", header: ta("admin.coupons.col.given"), numeric: true },
          { key: "valid", header: ta("admin.coupons.col.valid") },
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
                title: ta("admin.coupons.empty.tabTitle", {
                  state: COUPON_STATE[state].label.toLowerCase(),
                }),
                body: ta("admin.coupons.empty.tabBody"),
                icon: <Ticket size={40} aria-hidden />,
              }
            : {
                title: ta("admin.coupons.empty.title"),
                body: ta("admin.coupons.empty.body"),
                icon: <Ticket size={40} aria-hidden />,
                action: (
                  <Link href={`${PATH}/new`} className={buttonClass({ variant: "secondary" })}>
                    {ta("admin.coupons.create")}
                  </Link>
                ),
              }
        }
      />
    </>
  );
}
