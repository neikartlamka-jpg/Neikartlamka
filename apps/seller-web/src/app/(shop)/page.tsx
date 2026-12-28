import { ScrollRegion } from "@/components/scroll-region";
import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  CaretRight,
  ChatCircleText,
  CheckCircle,
  Package,
  Plus,
  Receipt,
  Stack,
  Star,
  WarningCircle,
} from "@phosphor-icons/react/ssr";
import { buttonClass, cn } from "@toumun/ui-web";
import { formatDay } from "@toumun/utils/date";
import { axisMoney, DailyBars, ShareBar, Sparkline } from "@/components/charts";
import { Delta, Kpi, KpiStrip, Panel, PanelLink, PageHeader, th, td } from "@/components/hub";
import { LiveRefresh } from "@/components/live-refresh";
import { OrderCard } from "@/components/order-card";
import { money } from "@/lib/format";
import { userApi } from "@/lib/session";
import type { SellerPermission } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";

export const metadata: Metadata = { title: ts("seller.nav.dashboard") };

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export default async function DashboardPage() {
  const api = await userApi();
  const home = await api.seller.home({});
  // Staff see only what their role allows (packages/contracts/src/staff.ts).
  const can = (p: SellerPermission) => home.me.permissions.includes(p);
  const fresh = can("orders") ? await api.seller.orders({ tab: "new" }) : [];
  const { counts, totals, attention } = home;

  // Last 14 days against the 14 before.
  const recent = home.daily.slice(-14);
  const before = home.daily.slice(0, -14);
  const sales = sum(recent.map((d) => d.salesPaise));
  const salesBefore = sum(before.map((d) => d.salesPaise));
  const orders = sum(recent.map((d) => d.orders));
  const ordersBefore = sum(before.map((d) => d.orders));
  const aov = orders ? Math.round(sales / orders) : 0;
  const aovBefore = ordersBefore ? Math.round(salesBefore / ordersBefore) : 0;
  const bestTotal = sum(home.bestSellers.map((b) => b.salesPaise));

  const stages = [
    {
      label: ts("seller.home.stageToAccept"),
      n: counts.new,
      href: "/orders",
      hint: ts("seller.home.stageToAcceptHint"),
    },
    {
      label: ts("seller.home.stageToPack"),
      n: counts.preparing,
      href: "/orders?tab=preparing",
      hint: ts("seller.home.stageToPackHint"),
    },
    {
      label: ts("seller.home.stageReady"),
      n: counts.ready,
      href: "/orders?tab=ready",
      hint: ts("seller.home.stageReadyHint"),
    },
    {
      label: ts("seller.home.stageOut"),
      n: counts.outForDelivery,
      href: "/orders?tab=ready",
      hint: ts("seller.home.stageOutHint"),
    },
  ];

  const todo = [
    {
      n: counts.new,
      text: ts("seller.home.todoAccept", { count: counts.new }),
      href: "/orders",
      icon: Receipt,
      urgent: true,
      perm: "orders" as const,
    },
    {
      n: counts.preparing,
      text: ts("seller.home.todoPack", { count: counts.preparing }),
      href: "/orders?tab=preparing",
      icon: Package,
      urgent: true,
      perm: "orders" as const,
    },
    {
      n: attention.outOfStock,
      text: ts("seller.home.todoRestock", { count: attention.outOfStock }),
      href: "/stock?filter=out",
      icon: Stack,
      perm: "catalog" as const,
    },
    {
      n: Math.max(0, home.lowStock - attention.outOfStock),
      text: ts("seller.home.todoTopUp", {
        count: Math.max(0, home.lowStock - attention.outOfStock),
      }),
      href: "/stock?filter=low",
      icon: Stack,
      perm: "catalog" as const,
    },
    {
      n: attention.notApproved,
      text: ts("seller.home.todoFix", { count: attention.notApproved }),
      href: "/products",
      icon: WarningCircle,
      perm: "catalog" as const,
    },
    {
      n: attention.unansweredReviews,
      text: ts("seller.home.todoReply", { count: attention.unansweredReviews }),
      href: "/reviews?show=unanswered",
      icon: ChatCircleText,
      perm: "catalog" as const,
    },
  ].filter((t) => t.n > 0 && can(t.perm));

  return (
    <div>
      <LiveRefresh />
      <PageHeader
        title={ts("seller.nav.dashboard")}
        description={ts("seller.home.headerDescription", {
          shop: home.store.name,
          day: formatDay(new Date()),
          summary:
            home.today.orders === 0
              ? ts("seller.home.noOrdersToday")
              : can("reports")
                ? ts("seller.home.ordersTodayWithSales", {
                    count: home.today.orders,
                    sales: money(home.today.salesPaise),
                  })
                : ts("seller.home.ordersToday", { count: home.today.orders }),
        })}
        actions={
          <>
            {can("catalog") ? (
              <Link
                href="/products/new"
                className={buttonClass({ variant: "secondary", size: "sm" })}
              >
                <Plus size={16} weight="bold" aria-hidden /> {ts("seller.home.addProduct")}
              </Link>
            ) : null}
            {can("orders") ? (
              <Link href="/orders" className={buttonClass({ size: "sm" })}>
                {ts("seller.home.goToOrders")}
              </Link>
            ) : null}
          </>
        }
      />

      {!home.store.isOpen ? (
        <p className="mb-4 flex items-start gap-2.5 rounded-sm border border-warning/30 bg-warning-subtle px-4 py-3 text-body-sm text-warning">
          <WarningCircle size={20} aria-hidden className="mt-px shrink-0" />
          {ts("seller.home.shopClosedBanner")}
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Order pipeline */}
        {can("orders") ? (
          <Panel
            title={ts("seller.home.ordersInProgress")}
            id="pipeline"
            action={<PanelLink href="/orders">{ts("seller.home.allOrders")}</PanelLink>}
            className="lg:col-span-2"
          >
            <ol className="grid grid-cols-2 md:grid-cols-4">
              {stages.map((s, i) => (
                <li
                  key={s.label}
                  className={cn(
                    "relative border-line",
                    i % 2 === 1 && "border-l",
                    i >= 2 && "border-t md:border-t-0",
                    i === 2 && "md:border-l",
                  )}
                >
                  <Link
                    href={s.href}
                    className="group flex h-full flex-col px-4 py-4 transition-colors duration-100 hover:bg-canvas"
                  >
                    <span className="flex items-center gap-2 text-caption font-medium text-ink-2">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "inline-flex size-5 items-center justify-center rounded-full text-micro font-semibold",
                          s.n > 0 && i < 2 ? "bg-navy text-white" : "bg-sunken text-ink-3",
                        )}
                      >
                        {i + 1}
                      </span>
                      {s.label}
                    </span>
                    <span
                      className={cn(
                        "mt-2 text-display font-semibold tabular-nums",
                        s.n > 0 ? "text-ink" : "text-ink-3",
                      )}
                    >
                      {s.n}
                    </span>
                    <span className="mt-1 flex items-center justify-between text-caption text-ink-3">
                      {s.hint}
                      <CaretRight
                        size={12}
                        aria-hidden
                        className="text-ink-3 opacity-0 transition-opacity group-hover:opacity-100"
                      />
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          </Panel>
        ) : null}

        {/* Needs attention */}
        <Panel title={ts("seller.shell.needsAttention")} id="todo">
          {todo.length === 0 ? (
            <div className="flex items-center gap-3 px-4 py-6 text-body-sm text-ink-2">
              <CheckCircle size={24} weight="fill" aria-hidden className="shrink-0 text-success" />
              {ts("seller.home.allCaughtUp")}
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {todo.map((t) => (
                <li key={t.text}>
                  <Link
                    href={t.href}
                    className="flex min-h-12 items-center gap-3 px-4 py-2 text-body-sm text-ink hover:bg-canvas"
                  >
                    <t.icon
                      size={18}
                      aria-hidden
                      className={t.urgent ? "shrink-0 text-navy" : "shrink-0 text-ink-3"}
                    />
                    <span className="flex-1">{t.text}</span>
                    <CaretRight size={14} aria-hidden className="text-ink-3" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {fresh.length > 0 ? (
        <section aria-labelledby="new-orders" className="mt-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 id="new-orders" className="text-body-sm font-semibold text-ink">
              {ts("seller.home.newOrdersWaiting")}
            </h2>
            <PanelLink href="/orders">{ts("seller.home.seeAll", { count: counts.new })}</PanelLink>
          </div>
          <ul className="flex flex-col gap-3">
            {fresh.slice(0, 3).map((o) => (
              <li key={o.id}>
                <OrderCard order={o} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Performance: sales figures for roles with reports, money for the owner. */}
      {can("reports") ? (
        <>
          <h2 className="sr-only">{ts("seller.home.performanceSr")}</h2>
          <KpiStrip className="mt-4">
            <Kpi
              label={ts("seller.home.kpiSales")}
              value={money(sales)}
              href="/reports?days=30"
              chart={<Sparkline values={recent.map((d) => d.salesPaise)} />}
              sub={<Delta now={sales} before={salesBefore} period={ts("seller.home.previous14Days")} />}
            />
            <Kpi
              label={ts("seller.home.kpiOrders")}
              value={String(orders)}
              href="/orders?tab=history"
              chart={<Sparkline values={recent.map((d) => d.orders)} />}
              sub={<Delta now={orders} before={ordersBefore} period={ts("seller.home.previous14Days")} />}
            />
            <Kpi
              label={ts("seller.home.kpiAov")}
              value={money(aov)}
              sub={<Delta now={aov} before={aovBefore} period={ts("seller.home.previous14Days")} />}
            />
            <Kpi
              label={ts("seller.home.kpiToday")}
              value={money(home.today.salesPaise)}
              href="/orders?tab=history"
              sub={
                <span className="text-caption text-ink-3">
                  {ts("seller.home.ordersSoFar", { count: home.today.orders })}
                </span>
              }
            />
          </KpiStrip>

          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <Panel
              title={ts("seller.home.salesByDay")}
              id="sales-chart"
              description={ts("seller.home.salesByDayHint")}
              action={<PanelLink href="/reports">{ts("seller.nav.reports")}</PanelLink>}
              className="lg:col-span-2"
              bodyClassName="px-4 pt-8 pb-4"
            >
              <DailyBars
                days={recent}
                value={(i) => recent[i]!.salesPaise}
                format={axisMoney}
                detail={(i) => ts("seller.home.orderCount", { count: recent[i]!.orders })}
                summary={ts("seller.home.salesChartSummary", { sales: money(sales), count: orders })}
              />
            </Panel>

            {can("payouts") ? (
              <Panel
                title={ts("seller.nav.payments")}
                id="money"
                action={<PanelLink href="/payouts">{ts("seller.home.details")}</PanelLink>}
              >
                <div className="px-4 py-4">
                  <p className="text-caption font-medium text-ink-2">{ts("seller.home.owedNow")}</p>
                  <p className="mt-1 text-display font-semibold text-ink tabular-nums">
                    {money(totals.pendingPayoutPaise)}
                  </p>
                  <p className="mt-1 text-caption text-ink-3">{ts("seller.home.paidWeekly")}</p>
                </div>
                <dl className="divide-y divide-line border-t border-line text-body-sm">
                  <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <dt className="text-ink-2">{ts("seller.home.totalEarnings")}</dt>
                    <dd className="font-semibold text-ink tabular-nums">
                      {money(totals.earningsPaise)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <dt className="text-ink-2">{ts("seller.home.paidToBank")}</dt>
                    <dd className="font-semibold text-ink tabular-nums">
                      {money(totals.completedPayoutPaise)}
                    </dd>
                  </div>
                </dl>
                <p className="border-t border-line px-4 py-2.5 text-caption text-ink-3">
                  {ts("seller.home.earningsNote")}
                </p>
              </Panel>
            ) : null}
          </div>
        </>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-3 lg:items-start">
        {can("reports") ? (
          <Panel
            title={ts("seller.home.bestSellers")}
            id="best"
            description={ts("seller.home.bestSellersHint")}
            action={<PanelLink href="/products">{ts("seller.nav.products")}</PanelLink>}
            className="lg:col-span-2"
          >
            {home.bestSellers.length === 0 ? (
              <p className="px-4 py-8 text-center text-body-sm text-ink-2">
                {ts("seller.home.bestSellersEmpty")}
              </p>
            ) : (
              <ScrollRegion
                className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-navy"
                label={ts("seller.home.bestSellersScroll")}
              >
                <table className="w-full text-body-sm sm:min-w-[30rem]">
                  <caption className="sr-only">{ts("seller.home.bestSellersCaption")}</caption>
                  <thead>
                    <tr>
                      <th scope="col" className={cn(th, "w-10 bg-surface")}>
                        #
                      </th>
                      <th scope="col" className={cn(th, "bg-surface")}>
                        {ts("seller.home.colProduct")}
                      </th>
                      <th scope="col" className={cn(th, "bg-surface text-right")}>
                        {ts("seller.home.colSold")}
                      </th>
                      <th scope="col" className={cn(th, "bg-surface text-right")}>
                        {ts("seller.home.colSales")}
                      </th>
                      <th scope="col" className={cn(th, "hidden w-32 bg-surface sm:table-cell")}>
                        {ts("seller.home.colShare")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {home.bestSellers.map((b, i) => (
                      <tr key={b.productId}>
                        <td className={cn(td, "text-ink-3 tabular-nums")}>{i + 1}</td>
                        <th
                          scope="row"
                          className={cn(td, "max-w-64 text-left font-medium break-words text-ink sm:truncate")}
                        >
                          {b.title}
                        </th>
                        <td className={cn(td, "text-right text-ink-2 tabular-nums")}>{b.units}</td>
                        <td className={cn(td, "text-right font-semibold text-ink tabular-nums")}>
                          {money(b.salesPaise)}
                        </td>
                        <td className={cn(td, "hidden sm:table-cell")}>
                          <span className="flex items-center gap-2">
                            <ShareBar pct={bestTotal ? (b.salesPaise / bestTotal) * 100 : 0} />
                            <span className="w-9 text-right text-caption text-ink-3 tabular-nums">
                              {bestTotal ? Math.round((b.salesPaise / bestTotal) * 100) : 0}%
                            </span>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollRegion>
            )}
          </Panel>
        ) : null}

        <Panel title={ts("seller.home.shopSummary")} id="summary">
          <ul className="divide-y divide-line text-body-sm">
            {(
              [
                [
                  ts("seller.home.totalSales"),
                  money(totals.salesPaise),
                  "/reports",
                  ts("seller.home.totalSalesHint"),
                  "reports",
                ],
                [
                  ts("seller.home.ordersNotDelivered"),
                  String(totals.pendingOrders),
                  "/orders",
                  null,
                  "orders",
                ],
                [
                  ts("seller.home.productsListed"),
                  String(totals.productsListed),
                  "/products",
                  null,
                  "catalog",
                ],
                [
                  ts("seller.home.unitsInStock"),
                  String(totals.availableUnits),
                  "/stock",
                  ts("seller.home.unitsInStockHint"),
                  "catalog",
                ],
              ] as const
            )
              .filter((row) => can(row[4]))
              .map(([k, v, href, hint]) => (
                <li key={k}>
                  <Link
                    href={href}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-canvas"
                  >
                    <span className="text-ink-2">
                      {k}
                      {hint ? <span className="block text-caption text-ink-3">{hint}</span> : null}
                    </span>
                    <span className="font-semibold text-ink tabular-nums">{v}</span>
                  </Link>
                </li>
              ))}
            {can("catalog") ? (
              <li>
                <Link
                  href="/reviews"
                  className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-canvas"
                >
                  <span className="text-ink-2">
                    {ts("seller.home.customerRating")}
                    <span className="block text-caption text-ink-3">
                      {ts("seller.home.reviewCount", { count: home.rating.count })}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1 font-semibold text-ink tabular-nums">
                    {home.rating.count ? (
                      <>
                        <Star size={14} weight="fill" aria-hidden className="text-warning" />
                        {home.rating.average.toFixed(1)}
                        <span className="sr-only"> {ts("seller.home.outOf5")}</span>
                      </>
                    ) : (
                      <span className="font-normal text-ink-3">{ts("seller.home.noReviewsYet")}</span>
                    )}
                  </span>
                </Link>
              </li>
            ) : null}
          </ul>
          {can("settings") ? (
            <Link
              href="/store"
              className="flex items-center justify-between gap-2 border-t border-line px-4 py-3 text-caption font-medium text-navy hover:bg-navy-subtle"
            >
              {ts("seller.home.editShopPage")} <ArrowRight size={12} aria-hidden />
            </Link>
          ) : null}
        </Panel>
      </div>
    </div>
  );
}
