import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { ChartLineUp, Info } from "@phosphor-icons/react/ssr";
import type { OwnSales } from "@toumun/contracts";
import { cn } from "@toumun/ui-web";
import { HelpLink } from "@/components/help-link";
import { ownStoreCrumbs, pctText } from "@/components/own-store/bits";
import { OwnStoreNav } from "@/components/own-store/own-store-nav";
import { ReportChart } from "@/components/reports-chart";
import { Empty, PageHeader, Panel, rowClass, Table, Thumb } from "@/components/ui";
import { dateShort, money } from "@/lib/format";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.ownStore.sales.title") };

type Period = OwnSales["today"];

const signed = (paise: number) => (paise < 0 ? `−${money(-paise)}` : money(paise));

function PeriodCard({ id, label, p }: { id: string; label: string; p: Period }) {
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-md border border-line bg-surface p-4">
      <h2 id={id} className="text-caption font-medium text-ink-3">
        {label}
      </h2>
      <p className="mt-1 text-h2 font-semibold text-ink tabular-nums">{money(p.salesPaise)}</p>
      <p className="text-caption text-ink-3">
        {ta("admin.ownStore.sales.orders", { count: p.orders })} ·{" "}
        {ta("admin.ownStore.sales.units", { count: p.units })}
      </p>
      <dl className="mt-3 border-t border-line pt-3">
        <dt className="text-caption text-ink-3">{ta("admin.ownStore.sales.margin")}</dt>
        <dd>
          {p.marginPaise === null ? (
            <span className="text-body-sm text-ink-3">{ta("admin.ownStore.sales.noMargin")}</span>
          ) : (
            <>
              <span
                className={cn(
                  "text-body font-semibold tabular-nums",
                  p.marginPaise < 0 ? "text-danger" : "text-ink",
                )}
              >
                {signed(p.marginPaise)}
              </span>
              <span className="block text-caption text-ink-3">
                {ta("admin.ownStore.sales.marginPct", { pct: pctText(p.marginPct) })}
              </span>
            </>
          )}
        </dd>
      </dl>
    </section>
  );
}

export default async function OwnStoreSalesPage() {
  await requirePermission("catalog.manage");
  const s = await (await userApi()).admin.ownStore.sales({});
  const anyDaily = s.daily.some((d) => d.salesPaise > 0);

  return (
    <>
      <PageHeader
        title={ta("admin.ownStore.sales.title")}
        description={ta("admin.ownStore.sales.desc")}
        crumbs={ownStoreCrumbs()}
        meta={<HelpLink article="own-store" topic={ta("admin.ownStore.help")} />}
      />
      <OwnStoreNav current="sales" />

      <div className="grid gap-3 sm:grid-cols-3">
        <PeriodCard id="p-today" label={ta("admin.ownStore.sales.today")} p={s.today} />
        <PeriodCard id="p-week" label={ta("admin.ownStore.sales.week")} p={s.week} />
        <PeriodCard id="p-month" label={ta("admin.ownStore.sales.month")} p={s.month} />
      </div>
      <p className="mt-2 flex items-start gap-1.5 text-caption text-ink-3">
        <Info size={14} aria-hidden className="mt-px shrink-0" />
        {ta("admin.ownStore.sales.costNote")}
      </p>

      <Panel title={ta("admin.ownStore.sales.chart")} id="sales-chart" className="mt-5 min-w-0">
        {anyDaily ? (
          <ReportChart
            points={s.daily.map((d) => ({ date: d.date, value: d.salesPaise }))}
            kind="money"
            name={ta("admin.ownStore.sales.chartName")}
          />
        ) : (
          <Empty
            icon={<ChartLineUp size={28} aria-hidden />}
            title={ta("admin.ownStore.sales.bestEmpty")}
            body={ta("admin.ownStore.sales.bestEmptyBody")}
          />
        )}
        <details className="group mt-4 rounded-sm border border-line">
          <summary className="flex min-h-11 cursor-pointer items-center px-3 text-body-sm font-medium text-navy select-none hover:bg-sunken">
            {ta("admin.ownStore.sales.daily")}
          </summary>
          <Table
            fit
            caption={ta("admin.ownStore.sales.daily")}
            head={
              <>
                <th scope="col">{ta("admin.ownStore.sales.day")}</th>
                <th scope="col" className="text-right">
                  {ta("admin.ownStore.sales.ordersCol")}
                </th>
                <th scope="col" className="text-right">
                  {ta("admin.ownStore.sales.sales")}
                </th>
              </>
            }
          >
            {[...s.daily].reverse().map((d) => (
              <tr key={d.date} className={rowClass}>
                <td>{dateShort(d.date)}</td>
                <td className="text-right tabular-nums">{d.orders.toLocaleString("en-IN")}</td>
                <td className="text-right tabular-nums">{money(d.salesPaise)}</td>
              </tr>
            ))}
          </Table>
        </details>
      </Panel>

      <Panel
        title={ta("admin.ownStore.sales.best")}
        id="best"
        className="mt-5 min-w-0"
        bodyClassName="p-0"
      >
        {s.bestSellers.length ? (
          <Table
            caption={ta("admin.ownStore.sales.best")}
            head={
              <>
                <th scope="col">{ta("admin.ownStore.sales.col.product")}</th>
                <th scope="col" className="text-right">
                  {ta("admin.ownStore.sales.col.units")}
                </th>
                <th scope="col" className="text-right">
                  {ta("admin.ownStore.sales.col.sales")}
                </th>
                <th scope="col" className="text-right">
                  {ta("admin.ownStore.sales.col.margin")}
                </th>
              </>
            }
          >
            {s.bestSellers.map((b) => (
              <tr key={b.productId} className={rowClass}>
                <td>
                  <div className="flex min-w-0 items-center gap-3">
                    <Thumb imageKey={b.imageKey} size={40} />
                    <Link
                      href={`/own-store/products/${b.productId}`}
                      className="line-clamp-2 min-w-0 font-medium break-words text-ink hover:text-navy hover:underline"
                    >
                      {b.title}
                    </Link>
                  </div>
                </td>
                <td className="text-right tabular-nums">{b.units.toLocaleString("en-IN")}</td>
                <td className="text-right tabular-nums">{money(b.salesPaise)}</td>
                <td
                  className={cn(
                    "text-right tabular-nums",
                    (b.marginPaise ?? 0) < 0 && "text-danger",
                  )}
                >
                  {b.marginPaise === null ? "—" : signed(b.marginPaise)}
                </td>
              </tr>
            ))}
          </Table>
        ) : (
          <Empty
            title={ta("admin.ownStore.sales.bestEmpty")}
            body={ta("admin.ownStore.sales.bestEmptyBody")}
          />
        )}
      </Panel>

      <p className="mt-5 rounded-md border border-line bg-surface px-4 py-3 text-body-sm text-ink-2">
        {ta("admin.ownStore.sales.commission", { amount: money(s.commissionPaise) })}
      </p>
    </>
  );
}
