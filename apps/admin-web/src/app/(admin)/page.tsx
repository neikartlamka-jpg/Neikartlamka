import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle,
  Clock,
  Lightning,
  Phone,
  WarningCircle,
} from "@phosphor-icons/react/ssr";
import type { ReactNode } from "react";
import type { DashboardException, DashboardSummary } from "@toumun/contracts";
import { cn } from "@toumun/ui-web";
import { KpiRow, KpiTile } from "@/components/kpi";
import { DashboardRefresh } from "@/components/dashboard-refresh";
import { ReportChart } from "@/components/reports-chart";
import { RiderAssign } from "@/components/rider-assign";
import { Chip, Empty, OrderChip, PageHeader, Panel } from "@/components/ui";
import { ago, money, moneyShort, time } from "@/lib/format";
import { can, quickActionsFor, quickActionTitle, type Staff } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { getStaff } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.nav.overview") };

const IST = "Asia/Kolkata";
const weekdayName = () =>
  new Intl.DateTimeFormat("en-IN", { weekday: "long", timeZone: IST }).format(new Date());
const todayLong = () =>
  new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: IST,
  }).format(new Date());

function greeting() {
  const h = Number(
    new Intl.DateTimeFormat("en-IN", { hour: "numeric", hour12: false, timeZone: IST }).format(
      new Date(),
    ),
  );
  return h < 12
    ? ta("admin.overview.greeting.morning")
    : h < 17
      ? ta("admin.overview.greeting.afternoon")
      : ta("admin.overview.greeting.evening");
}

/** Shared or role accounts ("NEIKart admin") get a plain greeting instead of "Good evening, NEIKart". */
function firstName(name: string | null | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0];
  if (!first || /^(neikart|admin|administrator|staff|support|team|ops|owner)$/i.test(first))
    return null;
  return first;
}

const n = (v: number) => v.toLocaleString("en-IN");
const tel = (p: string) => `tel:${p.replace(/[^\d+]/g, "")}`;

const linkBtn =
  "inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-sm border border-control bg-surface px-3.5 text-body-sm font-medium text-ink transition-[background-color,border-color] duration-150 hover:border-ink hover:bg-sunken";

// Running late --------------------------------------------------------------------------------------------------

function RunningLate({ rows }: { rows: DashboardSummary["runningLate"] }) {
  const shown = rows.slice(0, 6);
  return (
    <section
      id="running-late"
      aria-labelledby="late-title"
      className={cn(
        "mb-5 rounded-md border bg-surface",
        rows.length ? "border-danger/45" : "border-line",
      )}
    >
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h2 id="late-title" className="flex items-center gap-2 text-body font-semibold text-ink">
            <Clock
              size={18}
              weight="bold"
              aria-hidden
              className={rows.length ? "text-danger" : "text-success"}
            />
            {ta("admin.dashboard.late.title")}
            {rows.length ? (
              <span className="num rounded-full bg-danger px-2 text-caption font-semibold text-white">
                {rows.length}
              </span>
            ) : null}
          </h2>
          <p className="text-caption text-ink-3">{ta("admin.dashboard.late.desc")}</p>
        </div>
      </header>
      {rows.length === 0 ? (
        <p className="flex items-center gap-2 px-4 py-3 text-body-sm text-ink-2">
          <CheckCircle size={18} weight="fill" aria-hidden className="text-success" />
          {ta("admin.dashboard.late.none")}
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {shown.map((r) => (
            <li
              key={r.sellerOrderId}
              className="grid gap-3 px-4 py-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center"
            >
              <div className="min-w-0">
                <p
                  className={cn(
                    "text-body-sm font-semibold",
                    r.reason === "late" ? "text-danger" : "text-warning",
                  )}
                >
                  {ta(`admin.dashboard.late.reason.${r.reason}`, { mins: r.minutesGone })}
                </p>
                <p className="truncate text-body-sm text-ink">
                  <Link href={r.href} className="font-medium hover:text-navy hover:underline">
                    {r.subOrderNo}
                  </Link>{" "}
                  · {r.storeName}
                </p>
                <p className="text-caption text-ink-3">
                  {ta("admin.dashboard.late.promised", { time: time(r.promisedBy) })} ·{" "}
                  {r.rider
                    ? ta("admin.dashboard.late.riderIs", { name: r.rider.name })
                    : ta("admin.dashboard.late.noRider")}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {r.storePhone ? (
                  <a href={tel(r.storePhone)} className={linkBtn}>
                    <Phone size={16} aria-hidden />
                    {ta("admin.dashboard.late.callShop")}
                    <span className="sr-only">, {r.storeName}</span>
                  </a>
                ) : (
                  <span className="inline-flex min-h-11 items-center px-1 text-caption text-ink-3">
                    {ta("admin.dashboard.late.noShopPhone")}
                  </span>
                )}
                {r.rider?.phone ? (
                  <a href={tel(r.rider.phone)} className={linkBtn}>
                    <Phone size={16} aria-hidden />
                    {ta("admin.dashboard.late.callRider")}
                    <span className="sr-only">, {r.rider.name}</span>
                  </a>
                ) : null}
                {r.canAssignRider ? (
                  <RiderAssign
                    sellerOrderId={r.sellerOrderId}
                    subOrderNo={r.subOrderNo}
                    currentRiderId={r.rider?.id ?? null}
                  />
                ) : (
                  <Link href={r.href} className={linkBtn}>
                    {ta("admin.dashboard.late.open")}
                    <span className="sr-only">
                      {" "}
                      {ta("admin.dashboard.late.openSr", { subOrderNo: r.subOrderNo })}
                    </span>
                  </Link>
                )}
              </div>
            </li>
          ))}
          {rows.length > shown.length ? (
            <li className="px-4 py-3">
              <Link
                href="/delivery/live"
                className="text-body-sm font-medium text-navy hover:underline"
              >
                {ta("admin.dashboard.late.more", { count: rows.length - shown.length })}
              </Link>
            </li>
          ) : null}
        </ul>
      )}
    </section>
  );
}

// Exceptions queue ------------------------------------------------------------------------------------------------

function ExceptionsQueue({ items, now }: { items: DashboardException[]; now: number }) {
  const busy = items.filter((x) => x.count > 0);
  const clear = items.filter((x) => x.count === 0);
  const waiting = busy.reduce((a, b) => a + b.count, 0);
  const whenLabel = (x: DashboardException) => {
    if (!x.oldestAt) return null;
    const future = new Date(x.oldestAt).getTime() > now;
    return future
      ? ta("admin.dashboard.queue.due", { when: time(x.oldestAt) })
      : ta("admin.dashboard.queue.since", { when: ago(x.oldestAt) });
  };
  return (
    <section
      id="exceptions"
      aria-labelledby="queue-title"
      className="mb-5 rounded-md border border-line bg-surface"
    >
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h2 id="queue-title" className="text-body font-semibold text-ink">
            {ta("admin.dashboard.queue.title")}
          </h2>
          <p className="text-caption text-ink-3">{ta("admin.dashboard.queue.desc")}</p>
        </div>
        {waiting ? (
          <span className="num text-caption font-medium text-ink-2">
            {ta("admin.dashboard.queue.waiting", { count: waiting })}
          </span>
        ) : null}
      </header>
      {busy.length ? (
        <ul className="divide-y divide-line">
          {busy.map((x) => {
            const when = whenLabel(x);
            const label = ta(`admin.dashboard.ex.${x.key}`);
            return (
              <li key={x.key}>
                <Link
                  href={x.href}
                  className="group hover:bg-row-hover grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 transition-colors"
                >
                  <span className="num text-kpi font-semibold text-navy">{n(x.count)}</span>
                  <span className="min-w-0">
                    <span className="block text-body-sm font-medium text-ink group-hover:underline">
                      {label}
                    </span>
                    <span className="block text-caption text-ink-3">
                      {ta(`admin.dashboard.ex.${x.key}Hint`)}
                      {when ? ` · ${when}` : ""}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-body-sm font-medium text-navy max-sm:sr-only">
                    {ta("admin.dashboard.queue.open")}
                    <ArrowRight size={14} aria-hidden />
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="flex items-center gap-2 px-4 py-3 text-body-sm text-ink-2">
          <CheckCircle size={18} weight="fill" aria-hidden className="text-success" />
          {ta("admin.dashboard.queue.nothing")}
        </p>
      )}
      {busy.length && clear.length ? (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line px-4 py-3 text-caption text-ink-3">
          <span className="inline-flex items-center gap-1.5 font-medium text-success">
            <CheckCircle size={16} weight="fill" aria-hidden />
            {ta("admin.dashboard.queue.allClear", { count: clear.length })}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {clear.map((x) => ta(`admin.dashboard.ex.${x.key}`).toLowerCase()).join(", ")}
          </span>
        </p>
      ) : null}
    </section>
  );
}

// Quick actions -------------------------------------------------------------------------------------------------

function QuickActions({ staff }: { staff: Staff }) {
  const actions = quickActionsFor(staff);
  if (!actions.length) return null;
  return (
    <section aria-labelledby="quick-title" className="mb-5">
      <h2 id="quick-title" className="mb-2.5 text-body-sm font-semibold text-ink">
        {ta("admin.dashboard.quick.title")}
      </h2>
      <ul className="grid grid-cols-2 gap-2 lg:grid-cols-4 2xl:grid-cols-7">
        {actions.map((a) => (
          <li key={a.id} className="min-w-0">
            <Link
              href={a.href}
              className="flex min-h-12 items-center gap-2.5 rounded-md border border-line bg-surface px-3.5 py-2.5 text-body-sm font-medium text-ink transition-colors hover:border-navy/40 hover:bg-navy-subtle"
            >
              <Lightning size={16} weight="fill" aria-hidden className="shrink-0 text-navy" />
              <span className="min-w-0 flex-1">{quickActionTitle(a.id)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

// Role queues ---------------------------------------------------------------------------------------------------

function QueueCard({
  title,
  items,
}: {
  title: string;
  items: { label: string; value: string; hint?: string; href: string; tone?: "warning" }[];
}) {
  return (
    <section className="min-w-0 rounded-md border border-line bg-surface" aria-label={title}>
      <h3 className="border-b border-line px-4 py-2.5 text-body-sm font-semibold text-ink">
        {title}
      </h3>
      <ul className="divide-y divide-line">
        {items.map((it) => (
          <li key={it.label}>
            <Link
              href={it.href}
              className="hover:bg-row-hover flex min-h-12 items-center gap-3 px-4 py-2.5 transition-colors"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-body-sm text-ink">{it.label}</span>
                {it.hint ? <span className="block text-caption text-ink-3">{it.hint}</span> : null}
              </span>
              <span
                className={cn(
                  "num shrink-0 text-body font-semibold",
                  it.tone === "warning" ? "text-warning" : "text-ink",
                )}
              >
                {it.value}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Support, finance and catalogue staff: their own team's work leads the page. */
const teamFirst = (d: DashboardSummary) => d.focus === "support" || d.focus === "finance" || d.focus === "catalog";

function RoleQueues({ d }: { d: DashboardSummary }) {
  const cards: { key: string; node: ReactNode }[] = [];
  if (d.support)
    cards.push({
      key: "support",
      node: (
        <QueueCard
          title={ta("admin.dashboard.support.title")}
          items={[
            {
              label: ta("admin.dashboard.support.complaints"),
              value: n(d.support.complaintsWaiting),
              hint: ta("admin.dashboard.support.overdue", { count: d.support.complaintsOverdue }),
              href: "/support",
              tone: d.support.complaintsOverdue ? "warning" : undefined,
            },
            {
              label: ta("admin.dashboard.support.returns"),
              value: n(d.support.returnsWaiting),
              href: "/returns",
            },
            {
              label: ta("admin.dashboard.support.refunds"),
              value: n(d.support.refundsWaiting),
              hint: d.support.refundsWaiting ? money(d.support.refundsWaitingPaise) : undefined,
              href: "/refunds",
            },
            {
              label: ta("admin.dashboard.support.cancels"),
              value: n(d.support.cancelRequests),
              href: "/orders/cancellations",
            },
          ]}
        />
      ),
    });
  if (d.finance)
    cards.push({
      key: "finance",
      node: (
        <QueueCard
          title={ta("admin.dashboard.finance.title")}
          items={[
            {
              label: ta("admin.dashboard.finance.payoutsDue"),
              value: moneyShort(d.finance.payoutsDuePaise),
              hint: ta("admin.dashboard.finance.payoutsDueHint", {
                count: d.finance.payoutsDueShops,
                date: new Intl.DateTimeFormat("en-IN", {
                  weekday: "short",
                  day: "numeric",
                  month: "short",
                  timeZone: "UTC",
                }).format(new Date(`${d.finance.nextPayoutDate}T00:00:00Z`)),
              }),
              href: "/money/payouts",
            },
            {
              label: ta("admin.dashboard.finance.recon"),
              value: moneyShort(d.finance.reconciliationPaise),
              hint: ta("admin.dashboard.finance.reconHint", {
                count: d.finance.reconciliationOpen,
              }),
              href: "/money/reconciliation",
              tone: d.finance.reconciliationOpen ? "warning" : undefined,
            },
            {
              label: ta("admin.dashboard.finance.cod"),
              value: moneyShort(d.finance.codWithRidersPaise),
              hint: ta("admin.dashboard.finance.codHint", { count: d.finance.codWithRidersCount }),
              href: "/money/cod",
            },
            {
              label: ta("admin.dashboard.finance.approvals"),
              value: n(d.finance.approvalsWaiting),
              href: "/approvals",
            },
          ]}
        />
      ),
    });
  if (d.catalog)
    cards.push({
      key: "catalog",
      node: (
        <QueueCard
          title={ta("admin.dashboard.catalog.title")}
          items={[
            {
              label: ta("admin.dashboard.catalog.new"),
              value: n(d.catalog.productsNew),
              href: "/products/approvals",
            },
            {
              label: ta("admin.dashboard.catalog.edits"),
              value: n(d.catalog.productEdits),
              href: "/products/approvals?queue=edits",
            },
            {
              label: ta("admin.dashboard.catalog.low"),
              value: n(d.catalog.ownStoreLow + d.catalog.ownStoreOut),
              hint: ta("admin.dashboard.catalog.lowHint", { out: d.catalog.ownStoreOut }),
              href: "/inventory?stock=low",
              tone: d.catalog.ownStoreOut ? "warning" : undefined,
            },
            {
              label: ta("admin.dashboard.catalog.promotions"),
              value: n(d.catalog.promotionsWaiting),
              href: "/promotions",
            },
          ]}
        />
      ),
    });
  if (!cards.length) return null;
  // Staff see their own team's card first.
  const order = { support: 0, finance: 0, catalog: 0 } as Record<string, number>;
  if (d.focus !== "owner" && d.focus !== "other") order[d.focus] = -1;
  cards.sort((a, b) => (order[a.key] ?? 0) - (order[b.key] ?? 0));
  return (
    <section aria-labelledby="team-title" className="mb-5">
      <div className="mb-2.5">
        <h2 id="team-title" className="text-body-sm font-semibold text-ink">
          {ta(teamFirst(d) ? "admin.dashboard.team.titleMine" : "admin.dashboard.team.title")}
        </h2>
        <p className="text-caption text-ink-3">
          {ta(teamFirst(d) ? "admin.dashboard.team.descMine" : "admin.dashboard.team.desc")}
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {cards.map((c) => (
          <div key={c.key} className="min-w-0">
            {c.node}
          </div>
        ))}
      </div>
    </section>
  );
}

// Feed ------------------------------------------------------------------------------------------------------------

function SalesFeed({ rows }: { rows: DashboardSummary["feed"] }) {
  return (
    <Panel
      id="feed"
      title={ta("admin.dashboard.feed.title")}
      bodyClassName="p-0"
      action={
        <Link
          href="/sales"
          className="inline-flex min-h-11 items-center text-body-sm font-medium text-navy hover:underline"
        >
          {ta("admin.dashboard.feed.all")}
        </Link>
      }
    >
      <p className="border-b border-line px-4 py-2.5 text-caption text-ink-3">
        {ta("admin.dashboard.feed.desc")}
      </p>
      {rows.length === 0 ? (
        <Empty
          title={ta("admin.dashboard.feed.empty")}
          body={ta("admin.dashboard.feed.emptyBody")}
        />
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={r.orderId}>
              <Link
                href={`/orders/${r.orderId}`}
                className="hover:bg-row-hover grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-4 py-3 transition-colors"
              >
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-body-sm font-semibold text-ink">{r.orderNo}</span>
                    {r.express ? (
                      <Chip tone="navy">{ta("admin.dashboard.feed.express")}</Chip>
                    ) : null}
                    <OrderChip status={r.status} />
                  </span>
                  <span className="mt-0.5 block truncate text-caption text-ink-3">
                    {r.shops.join(", ")}
                    {r.locality ? ` · ${r.locality}` : ""}
                  </span>
                </span>
                <span className="text-right">
                  <span className="num block text-body-sm font-semibold text-ink">
                    {money(r.totalPaise)}
                  </span>
                  <span className="block text-caption text-ink-3">
                    {r.paymentMethod === "cod"
                      ? ta("admin.dashboard.feed.cash")
                      : ta("admin.dashboard.feed.online")}{" "}
                    · {ago(r.placedAt)}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

// Page ------------------------------------------------------------------------------------------------------------

export default async function DashboardPage() {
  const staff = await getStaff();
  const d = await (await userApi()).admin.dashboard.summary({});
  const signIns = can(staff, "system.view")
    ? await (await userApi()).admin.signInStats({ days: 30 })
    : null;
  const name = firstName(staff.name);
  const day = weekdayName();
  const vsDay = ta("admin.dashboard.vsDay", { day });
  const alertCount =
    d.runningLate.length + d.exceptions.reduce((a, x) => a + (x.count > 0 ? x.count : 0), 0);
  const onTimeText = d.onTime
    ? d.onTime.percent === null
      ? ta("admin.dashboard.kpi.onTimeNone")
      : ta("admin.dashboard.kpi.onTime", { percent: d.onTime.percent })
    : undefined;
  const hasTrend = d.trend.some((t) => t.orders > 0);

  return (
    <>
      <PageHeader
        title={
          name ? ta("admin.overview.greetingNamed", { greeting: greeting(), name }) : greeting()
        }
        description={
          d.today
            ? ta("admin.dashboard.description", { date: todayLong(), day })
            : ta("admin.dashboard.descriptionRole", { date: todayLong() })
        }
        meta={
          <span className="text-caption text-ink-3">
            {ta("admin.dashboard.updated", { time: time(d.generatedAt) })}
          </span>
        }
        actions={<DashboardRefresh />}
      />

      {/* The client's headline: sales, revenue, orders and alerts. */}
      {d.today && d.lastWeek ? (
        <section aria-label={ta("admin.dashboard.headline")} className="mb-5">
          <KpiRow className="lg:grid-cols-4">
            <KpiTile
              label={ta("admin.dashboard.kpi.sales")}
              value={moneyShort(d.today.gmvPaise)}
              delta={{ now: d.today.gmvPaise, before: d.lastWeek.gmvPaise }}
              period={vsDay}
              href="/sales"
            />
            <KpiTile
              label={ta("admin.dashboard.kpi.revenue")}
              value={moneyShort(d.today.revenuePaise)}
              delta={{ now: d.today.revenuePaise, before: d.lastWeek.revenuePaise }}
              period={vsDay}
              href="/money/commission"
            />
            <KpiTile
              label={ta("admin.dashboard.kpi.orders")}
              value={n(d.today.orders)}
              delta={{ now: d.today.orders, before: d.lastWeek.orders }}
              period={vsDay}
              href="/orders"
            />
            <KpiTile
              label={ta("admin.dashboard.kpi.alerts")}
              value={n(alertCount)}
              hint={ta("admin.dashboard.kpi.alertsHint", { count: alertCount })}
              tone={alertCount ? "warning" : "success"}
              icon={
                alertCount ? (
                  <WarningCircle size={14} weight="fill" aria-hidden className="text-warning" />
                ) : undefined
              }
              href="#exceptions"
            />
          </KpiRow>
          {onTimeText ? (
            <p className="mt-2 flex items-center gap-1.5 text-caption text-ink-2">
              <Clock size={14} aria-hidden className="text-ink-3" />
              {onTimeText}
              {" · "}
              <Link href="/on-time" className="font-medium text-navy hover:underline">
                {ta("admin.route.onTime.title")}
              </Link>
            </p>
          ) : null}
        </section>
      ) : null}

      {teamFirst(d) ? <RoleQueues d={d} /> : null}

      {/* The exceptions queue: "Running late" at the very top, then everything else waiting. */}
      {can(staff, "orders.view") ? <RunningLate rows={d.runningLate} /> : null}
      <ExceptionsQueue items={d.exceptions} now={Date.parse(d.generatedAt)} />

      <QuickActions staff={staff} />

      {d.today && d.lastWeek ? (
        <section aria-labelledby="compare-title" className="mb-5">
          <h2 id="compare-title" className="mb-2.5 text-body-sm font-semibold text-ink">
            {ta("admin.dashboard.compare.title", { day })}
          </h2>
          <KpiRow className="lg:grid-cols-4">
            <KpiTile
              label={ta("admin.dashboard.compare.aov")}
              value={moneyShort(d.today.aovPaise)}
              delta={{ now: d.today.aovPaise, before: d.lastWeek.aovPaise }}
              period={vsDay}
              hint={ta("admin.dashboard.compare.nothingBefore", { day })}
            />
            <KpiTile
              label={ta("admin.dashboard.compare.newCustomers")}
              value={n(d.today.newCustomers)}
              delta={{ now: d.today.newCustomers, before: d.lastWeek.newCustomers }}
              period={vsDay}
              hint={ta("admin.dashboard.compare.nothingBefore", { day })}
              href="/customers"
            />
            <KpiTile
              label={ta("admin.dashboard.compare.activeSellers")}
              value={n(d.today.activeSellers)}
              delta={{ now: d.today.activeSellers, before: d.lastWeek.activeSellers }}
              period={vsDay}
              hint={ta("admin.dashboard.compare.nothingBefore", { day })}
              href="/sellers"
            />
            <KpiTile
              label={ta("admin.dashboard.compare.onTime")}
              value={d.onTime?.percent === null || !d.onTime ? "—" : `${d.onTime.percent}%`}
              hint={
                d.onTime && d.onTime.delivered
                  ? ta("admin.dashboard.compare.onTimeOf", {
                      onTime: d.onTime.onTime,
                      delivered: d.onTime.delivered,
                    })
                  : ta("admin.dashboard.compare.onTimeEmpty")
              }
              tone={
                d.onTime?.percent == null
                  ? "neutral"
                  : d.onTime.percent >= 90
                    ? "success"
                    : d.onTime.percent >= 75
                      ? "warning"
                      : "danger"
              }
              href="/on-time"
            />
          </KpiRow>
        </section>
      ) : null}

      {teamFirst(d) ? null : <RoleQueues d={d} />}

      {d.today ? (
        <div className="mb-5 grid gap-5 xl:grid-cols-2">
          <section
            id="chart-orders"
            aria-label={ta("admin.dashboard.chart.orders")}
            className="min-w-0 rounded-md border border-line bg-surface p-4"
          >
            <p className="mb-1 text-caption text-ink-3">{ta("admin.dashboard.chart.range")}</p>
            {hasTrend ? (
              <ReportChart
                points={d.trend.map((t) => ({ date: t.date, value: t.orders }))}
                kind="integer"
                name={ta("admin.dashboard.chart.ordersName")}
              />
            ) : (
              <p className="text-body-sm text-ink-3">{ta("admin.dashboard.chart.empty")}</p>
            )}
          </section>
          <section
            id="chart-gmv"
            aria-label={ta("admin.dashboard.chart.gmv")}
            className="min-w-0 rounded-md border border-line bg-surface p-4"
          >
            <p className="mb-1 text-caption text-ink-3">{ta("admin.dashboard.chart.range")}</p>
            {hasTrend ? (
              <ReportChart
                points={d.trend.map((t) => ({ date: t.date, value: t.gmvPaise }))}
                kind="money"
                name={ta("admin.dashboard.chart.gmvName")}
              />
            ) : (
              <p className="text-body-sm text-ink-3">{ta("admin.dashboard.chart.empty")}</p>
            )}
          </section>
        </div>
      ) : null}

      {can(staff, "orders.view") ? (
        <div className="mb-5">
          <SalesFeed rows={d.feed} />
        </div>
      ) : null}

      {signIns ? (
        <Panel
          title={ta("admin.overview.signins.title")}
          id="signins"
          action={
            <span className="text-caption text-ink-3">{ta("admin.overview.signins.range")}</span>
          }
        >
          <div className="grid gap-5 md:grid-cols-[16rem_minmax(0,1fr)]">
            <dl className="grid grid-cols-2 gap-3 md:grid-cols-1">
              <div>
                <dt className="text-caption text-ink-3">{ta("admin.overview.signins.otps")}</dt>
                <dd className="num text-h2 font-semibold">{n(signIns.otpsSent)}</dd>
                <dd className="text-caption text-ink-3">
                  {ta("admin.overview.signins.otpsToday", { count: signIns.otpsSentToday })}
                </dd>
              </div>
              <div>
                <dt className="text-caption text-ink-3">{ta("admin.overview.signins.signIns")}</dt>
                <dd className="num text-h2 font-semibold">{n(signIns.signIns)}</dd>
              </div>
            </dl>
            {signIns.byMethod.length === 0 ? (
              <p className="self-center text-body-sm text-ink-3">
                {ta("admin.overview.signins.empty")}
              </p>
            ) : (
              <ul
                className="flex flex-col gap-2.5 self-center"
                aria-label={ta("admin.overview.signins.byMethod")}
              >
                {signIns.byMethod.map((m) => {
                  const pct = signIns.signIns ? Math.round((m.count / signIns.signIns) * 100) : 0;
                  return (
                    <li
                      key={m.method}
                      className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_4.5rem] items-center gap-3"
                    >
                      <span className="truncate text-body-sm">{m.label}</span>
                      <span className="h-2 overflow-hidden rounded-full bg-sunken" aria-hidden>
                        <span
                          className="block h-full rounded-full bg-navy"
                          style={{ width: `${pct}%` }}
                        />
                      </span>
                      <span className="num text-right text-body-sm">
                        {m.count} <span className="text-caption text-ink-3">({pct}%)</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Panel>
      ) : null}
    </>
  );
}
