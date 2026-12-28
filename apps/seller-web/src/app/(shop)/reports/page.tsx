import type { Metadata } from "next";
import { DownloadSimple, FilePdf } from "@phosphor-icons/react/ssr";
import type { ProductReportRow } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";
import { buttonClass, cn } from "@toumun/ui-web";
import { formatDay } from "@toumun/utils/date";
import { axisMoney, DailyBars } from "@/components/charts";
import { Chip, Delta, Kpi, KpiStrip, LinkTabs, PageHeader, Panel, td, th } from "@/components/hub";
import { money } from "@/lib/format";
import { REPORT_RANGES as RANGES } from "@/lib/report-export";
import { requirePermission, userApi } from "@/lib/session";
import { ScrollRegion } from "@/components/scroll-region";

export const metadata: Metadata = { title: ts("seller.reports.title") };

const total = (rows: { orders: number; unitsSold: number; salesPaise: number }[]) =>
  rows.reduce(
    (a, r) => ({
      orders: a.orders + r.orders,
      units: a.units + r.unitsSold,
      paise: a.paise + r.salesPaise,
    }),
    { orders: 0, units: 0, paise: 0 },
  );

export default async function ReportsPage({ searchParams }: PageProps<"/reports">) {
  await requirePermission("reports");
  const sp = await searchParams;
  const days = RANGES.find((d) => String(d) === sp.days) ?? 30;
  const api = await userApi();
  // Ask for twice the period when we can, to compare with the period before (the API allows up to 90 days).
  const span = Math.min(days * 2, 90);
  const [series, stock, breakdown] = await Promise.all([
    api.reports.sales({ days: span }),
    api.reports.stock({}),
    api.reports.breakdown({ days }),
  ]);
  const fast = breakdown.products.filter((r) => r.movement === "fast").slice(0, 8);
  const slow = breakdown.products.filter((r) => r.movement === "slow").slice(0, 8);
  const sales = series.slice(-days);
  const earlier = span > days ? series.slice(0, -days) : null;
  const now = total(sales);
  const before = earlier ? total(earlier) : null;
  const period = ts("seller.reports.previousDays", { days });
  const stockValue = stock.reduce((n, r) => n + r.valuePaise, 0);
  const low = stock.filter((r) => r.status !== "ok").length;
  const best = sales.reduce((b, r) => (r.salesPaise > (b?.salesPaise ?? 0) ? r : b), sales[0]);

  return (
    <div>
      <PageHeader
        title={ts("seller.reports.title")}
        description={ts("seller.reports.description")}
        actions={
          <div className="flex flex-wrap gap-2">
            <a
              href={`/reports/pdf?days=${days}`}
              download
              className={buttonClass({ variant: "secondary", size: "sm" })}
            >
              <FilePdf size={16} aria-hidden /> {ts("seller.reports.pdf")}
            </a>
            <a
              href={`/reports/export.xls?days=${days}`}
              download
              className={buttonClass({ variant: "secondary", size: "sm" })}
            >
              <DownloadSimple size={16} aria-hidden /> {ts("seller.reports.excel")}
            </a>
            <a
              href={`/reports/export?days=${days}`}
              download
              className={buttonClass({ variant: "secondary", size: "sm" })}
            >
              <DownloadSimple size={16} aria-hidden /> {ts("seller.reports.csv")}
            </a>
          </div>
        }
      />
      <LinkTabs
        label={ts("seller.reports.period")}
        current={String(days)}
        className="mb-4"
        items={RANGES.map((d) => ({
          key: String(d),
          label: ts("seller.reports.lastDays", { days: d }),
          href: `/reports?days=${d}`,
        }))}
      />

      <h2 className="sr-only">{ts("seller.reports.totalsFor", { days })}</h2>
      <KpiStrip>
        <Kpi
          label={ts("seller.reports.sales")}
          value={money(now.paise)}
          sub={before ? <Delta now={now.paise} before={before.paise} period={period} /> : null}
        />
        <Kpi
          label={ts("seller.reports.orders")}
          value={String(now.orders)}
          sub={before ? <Delta now={now.orders} before={before.orders} period={period} /> : null}
        />
        <Kpi
          label={ts("seller.reports.itemsSold")}
          value={String(now.units)}
          sub={before ? <Delta now={now.units} before={before.units} period={period} /> : null}
        />
        <Kpi
          label={ts("seller.reports.bestDay")}
          value={best && best.salesPaise > 0 ? money(best.salesPaise) : ts("seller.reports.noneYet")}
          sub={
            best && best.salesPaise > 0 ? (
              <span className="text-caption text-ink-3">{formatDay(best.date)}</span>
            ) : null
          }
        />
      </KpiStrip>

      <Panel
        title={ts("seller.reports.salesByDay")}
        id="sales"
        description={ts("seller.reports.salesByDayDescription")}
        className="mt-4"
        bodyClassName="px-4 pt-8 pb-4"
      >
        <DailyBars
          days={sales}
          value={(i) => sales[i]!.salesPaise}
          format={axisMoney}
          detail={(i) => ts("seller.reports.ordersCount", { count: sales[i]!.orders })}
          summary={ts("seller.reports.salesSummary", {
            days,
            amount: money(now.paise),
            orders: now.orders,
          })}
          empty={ts("seller.reports.salesEmpty")}
          height={180}
        />
      </Panel>

      <div className="mt-4 grid gap-4 xl:grid-cols-2 xl:items-start">
        <Panel
          title={ts("seller.reports.fastMovers")}
          id="fast"
          description={ts("seller.reports.fastMoversDescription")}
        >
          <MoverList rows={fast} empty={ts("seller.reports.fastMoversEmpty")} />
        </Panel>
        <Panel
          title={ts("seller.reports.slowMovers")}
          id="slow"
          description={ts("seller.reports.slowMoversDescription")}
        >
          <MoverList rows={slow} empty={ts("seller.reports.slowMoversEmpty")} />
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] xl:items-start">
        <Panel title={ts("seller.reports.salesByProduct")} id="byproduct">
          {breakdown.products.length === 0 ? (
            <p className="px-4 py-6 text-body-sm text-ink-3">{ts("seller.reports.noProducts")}</p>
          ) : (
            <ScrollRegion
              className="max-h-[28rem] overflow-auto"
              label={ts("seller.reports.salesByProductScroll")}
            >
              <table className="w-full min-w-[34rem] text-left text-body-sm">
                <caption className="sr-only">
                  {ts("seller.reports.salesByProductCaption", { days })}
                </caption>
                <thead>
                  <tr>
                    <th scope="col" className={th}>
                      {ts("seller.reports.col.product")}
                    </th>
                    <th scope="col" className={cn(th, "text-right")}>
                      {ts("seller.reports.col.sold")}
                    </th>
                    <th scope="col" className={cn(th, "text-right")}>
                      {ts("seller.reports.sales")}
                    </th>
                    <th scope="col" className={cn(th, "text-right")}>
                      {ts("seller.reports.col.inStock")}
                    </th>
                    <th scope="col" className={th}>
                      {ts("seller.reports.col.movement")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {breakdown.products.map((r) => (
                    <tr key={r.productId} className="hover:bg-canvas">
                      <th scope="row" className={cn(td, "font-normal py-2 text-ink")}>
                        {r.title}
                        <span className="block text-caption text-ink-3">{r.category}</span>
                      </th>
                      <td className={cn(td, "py-2 text-right tabular-nums")}>{r.unitsSold}</td>
                      <td className={cn(td, "py-2 text-right font-medium tabular-nums")}>
                        {money(r.salesPaise)}
                      </td>
                      <td className={cn(td, "py-2 text-right tabular-nums")}>{r.inStock}</td>
                      <td className={cn(td, "py-2")}>
                        <MovementChip movement={r.movement} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollRegion>
          )}
        </Panel>
        <Panel title={ts("seller.reports.salesByCategory")} id="bycategory">
          {breakdown.categories.length === 0 ? (
            <p className="px-4 py-6 text-body-sm text-ink-3">{ts("seller.reports.noSalesInPeriod")}</p>
          ) : (
            <ScrollRegion className="overflow-x-auto" label={ts("seller.reports.salesByCategoryCaption", { days })}>
              <table className="w-full min-w-[24rem] text-left text-body-sm">
                <caption className="sr-only">
                  {ts("seller.reports.salesByCategoryCaption", { days })}
                </caption>
                <thead>
                  <tr>
                    <th scope="col" className={th}>
                      {ts("seller.reports.col.category")}
                    </th>
                    <th scope="col" className={cn(th, "text-right")}>
                      {ts("seller.reports.orders")}
                    </th>
                    <th scope="col" className={cn(th, "text-right")}>
                      {ts("seller.reports.col.items")}
                    </th>
                    <th scope="col" className={cn(th, "text-right")}>
                      {ts("seller.reports.sales")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {breakdown.categories.map((r) => (
                    <tr key={r.category} className="hover:bg-canvas">
                      <th scope="row" className={cn(td, "font-normal py-2 text-ink")}>
                        {r.category}
                      </th>
                      <td className={cn(td, "py-2 text-right tabular-nums")}>{r.orders}</td>
                      <td className={cn(td, "py-2 text-right tabular-nums")}>{r.unitsSold}</td>
                      <td className={cn(td, "py-2 text-right font-medium tabular-nums")}>
                        {money(r.salesPaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollRegion>
          )}
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2 xl:items-start">
        <Panel title={ts("seller.reports.dayByDay")} id="daily">
          <ScrollRegion className="max-h-[28rem] overflow-auto" label={ts("seller.reports.salesByDayScroll")}>
            <table className="w-full min-w-[26rem] text-left text-body-sm">
              <caption className="sr-only">{ts("seller.reports.salesByDayCaption", { days })}</caption>
              <thead>
                <tr>
                  <th scope="col" className={th}>
                    {ts("seller.reports.col.day")}
                  </th>
                  <th scope="col" className={cn(th, "text-right")}>
                    {ts("seller.reports.orders")}
                  </th>
                  <th scope="col" className={cn(th, "text-right")}>
                    {ts("seller.reports.col.items")}
                  </th>
                  <th scope="col" className={cn(th, "text-right")}>
                    {ts("seller.reports.sales")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {[...sales].reverse().map((r) => (
                  <tr
                    key={r.date}
                    className={cn("hover:bg-canvas", r.orders === 0 && "text-ink-3")}
                  >
                    <th scope="row" className={cn(td, "font-normal py-2 whitespace-nowrap")}>
                      {formatDay(r.date)}
                    </th>
                    <td className={cn(td, "py-2 text-right tabular-nums")}>{r.orders}</td>
                    <td className={cn(td, "py-2 text-right tabular-nums")}>{r.unitsSold}</td>
                    <td className={cn(td, "py-2 text-right font-medium tabular-nums")}>
                      {money(r.salesPaise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        </Panel>

        <Panel
          title={ts("seller.reports.stock")}
          id="stockr"
          description={
            ts("seller.reports.stockWorth", { amount: money(stockValue) }) +
            (low ? ts("seller.reports.stockLow", { count: low }) : "")
          }
        >
          <ScrollRegion className="max-h-[28rem] overflow-auto" label={ts("seller.reports.stockScroll")}>
            <table className="w-full min-w-[26rem] text-left text-body-sm">
              <caption className="sr-only">{ts("seller.reports.stockCaption")}</caption>
              <thead>
                <tr>
                  <th scope="col" className={th}>
                    {ts("seller.reports.col.item")}
                  </th>
                  <th scope="col" className={cn(th, "text-right")}>
                    {ts("seller.reports.col.inStock")}
                  </th>
                  <th scope="col" className={cn(th, "text-right")}>
                    {ts("seller.reports.col.value")}
                  </th>
                  <th scope="col" className={th}>
                    {ts("seller.reports.col.status")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {stock.map((r) => (
                  <tr key={r.sku} className="hover:bg-canvas">
                    <th scope="row" className={cn(td, "font-normal py-2 text-ink")}>
                      {r.productTitle}
                      <span className="block text-caption text-ink-3">
                        {ts("seller.reports.sku", { sku: r.sku })}
                      </span>
                    </th>
                    <td className={cn(td, "py-2 text-right tabular-nums")}>{r.onHand}</td>
                    <td className={cn(td, "py-2 text-right tabular-nums")}>
                      {money(r.valuePaise)}
                    </td>
                    <td className={cn(td, "py-2")}>
                      {r.status === "out" ? (
                        <Chip tone="danger">{ts("seller.reports.stockOut")}</Chip>
                      ) : r.status === "low" ? (
                        <Chip tone="warning">{ts("seller.reports.stockRunningLow")}</Chip>
                      ) : (
                        <Chip tone="success">{ts("seller.reports.stockInStock")}</Chip>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        </Panel>
      </div>
    </div>
  );
}

function MovementChip({ movement }: { movement: ProductReportRow["movement"] }) {
  if (movement === "fast") return <Chip tone="success">{ts("seller.reports.fastMover")}</Chip>;
  if (movement === "slow") return <Chip tone="warning">{ts("seller.reports.slowMover")}</Chip>;
  return <Chip tone="neutral">{ts("seller.reports.steady")}</Chip>;
}

function MoverList({ rows, empty }: { rows: ProductReportRow[]; empty: string }) {
  if (rows.length === 0) return <p className="px-4 py-6 text-body-sm text-ink-3">{empty}</p>;
  return (
    <ol className="divide-y divide-line">
      {rows.map((r) => (
        <li key={r.productId} className="flex items-baseline justify-between gap-3 px-4 py-2.5">
          <span className="min-w-0 text-body-sm text-ink">
            <span className="block truncate">{r.title}</span>
            <span className="block text-caption text-ink-3">
              {ts("seller.reports.inStockCount", { count: r.inStock })}
            </span>
          </span>
          <span className="shrink-0 text-right text-body-sm tabular-nums">
            {ts("seller.reports.soldCount", { count: r.unitsSold })}
            <span className="block text-caption text-ink-3">{money(r.salesPaise)}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
