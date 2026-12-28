import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PencilSimple } from "@phosphor-icons/react/ssr";
import { ORPCError } from "@toumun/api-client";
import { buttonClass } from "@toumun/ui-web";
import { DetailLayout, DetailSection } from "@/components/detail-layout";
import { FieldHint } from "@/components/field-hint";
import { HelpLink } from "@/components/help-link";
import { KpiRow, KpiTile } from "@/components/kpi";
import { CouponActions } from "@/components/marketing/coupon-actions";
import { CouponForm } from "@/components/marketing/coupon-form";
import {
  COUPON_STATE,
  couponScopeText,
  discountText,
  fundedByText,
  historyInWords,
  rangeText,
} from "@/components/marketing/units";
import { UsageChart } from "@/components/marketing/usage-chart";
import { Chip, Facts, PageHeader } from "@/components/ui";
import { dateTime, money, moneyShort } from "@/lib/format";
import { routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: routeTitle("coupons") };

const limit = (n: number | null) =>
  n === null ? ta("admin.marketing.noLimit") : n.toLocaleString("en-IN");

export default async function CouponPage({
  params,
  searchParams,
}: PageProps<"/marketing/coupons/[id]">) {
  await requirePermission("marketing.manage");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const api = await userApi();
  const c = await api.admin.coupon({ id }).catch((e: unknown) => {
    if (e instanceof ORPCError && (e.status === 404 || e.status === 400)) notFound();
    throw e;
  });
  const crumbs = [{ label: routeTitle("coupons"), href: "/marketing/coupons" }];

  if (sp.edit === "1" && c.state !== "archived") {
    const lookups = await api.admin.marketingLookups({});
    return (
      <div className="max-w-5xl mx-auto">
        <PageHeader
          title={ta("admin.coupons.form.editTitle", { code: c.code })}
          description={ta("admin.coupons.form.editDesc")}
          crumbs={[...crumbs, { label: c.code, href: `/marketing/coupons/${c.id}` }]}
        />
        <CouponForm coupon={c} lookups={lookups} />
      </div>
    );
  }

  const s = COUPON_STATE[c.state];
  const r = c.report;
  const usedLast30 = r.byDay.reduce((a, d) => a + d.uses, 0);
  return (
    <DetailLayout
      crumbs={crumbs}
      title={<span className="font-mono tracking-wide">{c.code}</span>}
      meta={<Chip tone={s.tone}>{s.label}</Chip>}
      help={<HelpLink article="coupons" topic={routeTitle("coupons")} />}
      description={`${c.title} · ${discountText(c.type, c.value, c.maxDiscountPaise)}`}
      primaryAction={
        c.state !== "archived" ? (
          <Link href={`/marketing/coupons/${c.id}?edit=1`} className={buttonClass()}>
            <PencilSimple size={18} aria-hidden />
            {ta("admin.coupons.editCoupon")}
          </Link>
        ) : undefined
      }
      actions={<CouponActions id={c.id} code={c.code} state={c.state} size="md" />}
      summary={
        <KpiRow>
          <KpiTile
            label={ta("admin.coupons.kpi.uses")}
            value={r.uses.toLocaleString("en-IN")}
            hint={
              c.limitTotal
                ? ta("admin.coupons.kpi.ofLimit", { limit: c.limitTotal.toLocaleString("en-IN") })
                : undefined
            }
          />
          <KpiTile
            label={ta("admin.coupons.kpi.customers")}
            value={r.customers.toLocaleString("en-IN")}
          />
          <KpiTile
            label={ta("admin.coupons.kpi.discount")}
            value={moneyShort(r.discountPaise)}
            hint={fundedByText(c.fundedBy)}
          />
          <KpiTile label={ta("admin.coupons.kpi.orders")} value={moneyShort(r.ordersPaise)} />
        </KpiRow>
      }
      aside={
        <DetailSection title={ta("admin.marketing.details")}>
          <Facts
            cols={1}
            items={[
              {
                label: ta("admin.coupons.col.discount"),
                value: discountText(c.type, c.value, c.maxDiscountPaise),
              },
              {
                label: ta("admin.coupons.form.minOrder"),
                value: c.minOrderPaise ? money(c.minOrderPaise) : ta("admin.coupons.anyAmount"),
              },
              { label: ta("admin.coupons.col.scope"), value: couponScopeText(c) },
              { label: ta("admin.coupons.col.paidBy"), value: fundedByText(c.fundedBy) },
              {
                label: ta("admin.coupons.limits"),
                value: (
                  <span className="flex flex-col">
                    <span>{ta("admin.coupons.limitTotalIs", { n: limit(c.limitTotal) })}</span>
                    <span>{ta("admin.coupons.limitUserIs", { n: limit(c.limitPerUser) })}</span>
                    <span>{ta("admin.coupons.limitPhoneIs", { n: limit(c.limitPerPhone) })}</span>
                    <span>{ta("admin.coupons.limitDeviceIs", { n: limit(c.limitPerDevice) })}</span>
                  </span>
                ),
              },
              { label: ta("admin.coupons.col.valid"), value: rangeText(c.validFrom, c.validTo) },
              { label: ta("admin.marketing.created"), value: dateTime(c.createdAt) },
            ]}
          />
          {c.locked ? (
            <FieldHint className="mt-4">{ta("admin.coupons.form.lockedHint")}</FieldHint>
          ) : null}
          <FieldHint className="mt-2">{ta("admin.coupons.checkoutOnly")}</FieldHint>
        </DetailSection>
      }
      history={historyInWords(c.history)}
    >
      <DetailSection title={ta("admin.coupons.chart.title")}>
        {usedLast30 > 0 ? (
          <UsageChart data={r.byDay} />
        ) : (
          <p className="text-body-sm text-ink-3">{ta("admin.coupons.chart.none")}</p>
        )}
      </DetailSection>
      <DetailSection title={ta("admin.coupons.recent.title")} flush>
        {r.recent.length === 0 ? (
          <p className="px-4 py-6 text-body-sm text-ink-3">{ta("admin.coupons.recent.empty")}</p>
        ) : (
          <ul className="divide-y divide-line">
            {r.recent.map((u) => (
              <li
                key={`${u.orderId}-${u.at}`}
                className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 px-4 py-3 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto_auto]"
              >
                <div className="min-w-0">
                  <Link
                    href={`/orders/${u.orderId}`}
                    className="num font-medium text-ink hover:text-navy hover:underline"
                  >
                    {u.orderNo}
                  </Link>
                  <p className="truncate text-caption text-ink-3 sm:hidden">{u.customerName}</p>
                </div>
                <p className="truncate text-body-sm text-ink-2 max-sm:hidden">{u.customerName}</p>
                <p className="num text-right text-body-sm font-medium text-ink">
                  {ta("admin.coupons.recent.off", { amount: money(u.discountPaise) })}
                  <span className="font-normal block text-caption text-ink-3">
                    {ta("admin.coupons.recent.ofTotal", { amount: money(u.orderTotalPaise) })}
                  </span>
                </p>
                <p className="num text-right text-caption text-ink-3 max-sm:col-span-2 max-sm:text-left">
                  {dateTime(u.at)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </DetailSection>
    </DetailLayout>
  );
}
