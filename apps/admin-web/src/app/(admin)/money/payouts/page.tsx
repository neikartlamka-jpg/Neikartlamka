import { ta, type AdminKey } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, Bank, Receipt, Wallet } from "@phosphor-icons/react/ssr";
import { PAYOUT_RUN_STATUSES, PAYOUT_STATUSES } from "@toumun/contracts";
import { buttonClass } from "@toumun/ui-web";
import { DataTable, tableParams, type Row } from "@/components/data-table";
import { KpiRow, KpiTile } from "@/components/kpi";
import { MoneyNav } from "@/components/money/money-nav";
import { CreateRunButton } from "@/components/money/payout-actions";
import { AccountCell } from "@/components/money/payout-cells";
import {
  Amount,
  BlockerChip,
  Notice,
  pageOf,
  PayoutChip,
  providerLabel,
  RunChip,
  Stack,
} from "@/components/money/shared";
import { Chip, FilterTabs, PageHeader, withParams } from "@/components/ui";
import { dateShort, dateTime, money, moneyShort } from "@/lib/format";
import { isoDateOr, uuidOr } from "@/lib/inventory";
import { can } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.money.payouts.title") };

const PATH = "/money/payouts";
const VIEWS = ["upcoming", "runs", "all"] as const;
type View = (typeof VIEWS)[number];
const SHOWS = ["all", "payable", "blocked"] as const;

export default async function PayoutsPage({ searchParams }: PageProps<"/money/payouts">) {
  const staff = await requirePermission("money.view");
  const params = tableParams(await searchParams);
  const view: View = VIEWS.find((v) => v === params.view) ?? "upcoming";
  const manager = can(staff, "money.manage");

  const viewTabs = (
    <FilterTabs
      label={ta("admin.money.payouts.view")}
      tabs={VIEWS.map((v) => ({
        href: withParams(PATH, {}, { view: v === "upcoming" ? undefined : v }),
        label: ta(`admin.money.payouts.view.${v}` as AdminKey),
        current: view === v,
      }))}
    />
  );

  return (
    <>
      {view === "upcoming" ? (
        <Upcoming params={params} manager={manager} viewTabs={viewTabs} />
      ) : view === "runs" ? (
        <Runs params={params} viewTabs={viewTabs} />
      ) : (
        <AllPayouts params={params} viewTabs={viewTabs} />
      )}
    </>
  );
}

function Header({ actions }: { actions?: ReactNode }) {
  return (
    <>
      <PageHeader
        title={ta("admin.money.payouts.title")}
        description={ta("admin.money.payouts.desc")}
        crumbs={[{ label: ta("admin.money.overview.title"), href: "/money" }]}
        actions={actions}
      />
      <MoneyNav current="payouts" />
    </>
  );
}

// Upcoming ----------------------------------------------------------------------------------------------------------

async function Upcoming({
  params,
  manager,
  viewTabs,
}: {
  params: Record<string, string | undefined>;
  manager: boolean;
  viewTabs: ReactNode;
}) {
  const show = SHOWS.find((s) => s === params.show) ?? "all";
  const api = (await userApi()).admin.money;
  const [r, overview] = await Promise.all([
    api.upcoming({ q: params.q?.slice(0, 80), show }),
    api.overview({}),
  ]);
  const open = overview.openRun;

  const action = open ? (
    <Link
      href={`/money/payouts/runs/${open.id}`}
      className={buttonClass({ variant: manager ? "primary" : "secondary" })}
    >
      {ta("admin.money.payouts.openRun", { runNo: open.runNo })}
      <ArrowRight size={18} aria-hidden />
    </Link>
  ) : manager ? (
    <CreateRunButton
      totalPaise={r.totals.eligiblePaise}
      payableSellers={r.totals.payableSellers}
      payoutsConnected={overview.providers.payouts}
      testMode={overview.providers.testMode}
    />
  ) : null;

  const rows: Row[] = r.items.map((s) => ({
    id: s.sellerId,
    href: `/money/payouts/sellers/${s.sellerId}`,
    label: s.shopName,
    tone:
      s.blockers.includes("seller_hold") || s.blockers.includes("suspended")
        ? "warning"
        : undefined,
    cells: {
      shop: (
        <Link
          href={`/money/payouts/sellers/${s.sellerId}`}
          className="block min-w-0 truncate font-medium text-ink hover:text-navy hover:underline"
        >
          {s.shopName}
        </Link>
      ),
      account: <AccountCell account={s.account} />,
      due: (
        <Stack
          className="text-right"
          main={<Amount paise={s.eligiblePaise} strong />}
          sub={ta("admin.money.payouts.orders", { count: s.eligibleOrders })}
        />
      ),
      window: (
        <Stack
          className="text-right"
          main={<Amount paise={s.inWindowPaise} />}
          sub={ta("admin.money.payouts.orders", { count: s.inWindowOrders })}
        />
      ),
      held: s.heldPaise ? <Amount paise={s.heldPaise} /> : <span className="text-ink-3">—</span>,
      adjustments: s.adjustmentsPaise ? (
        <Amount paise={s.adjustmentsPaise} signed />
      ) : (
        <span className="text-ink-3">—</span>
      ),
      status: (
        <span className="flex min-w-0 flex-col items-start gap-1">
          {s.payable ? (
            <Chip tone="success">{ta("admin.money.payouts.payable")}</Chip>
          ) : (
            <span className="flex flex-wrap gap-1">
              {s.blockers.map((b) => (
                <BlockerChip key={b} blocker={b} />
              ))}
            </span>
          )}
          {s.holdReason ? (
            <span className="line-clamp-2 text-caption break-words text-ink-3">{s.holdReason}</span>
          ) : null}
        </span>
      ),
    },
  }));

  return (
    <>
      <Header actions={action} />
      {!manager ? <Notice>{ta("admin.money.common.readOnly")}</Notice> : null}
      <KpiRow className="mb-3">
        <KpiTile
          label={ta("admin.money.payouts.kpi.due")}
          value={moneyShort(r.totals.eligiblePaise)}
          hint={ta("admin.money.payouts.kpi.dueHint", { count: r.totals.payableSellers })}
          icon={<Wallet size={14} aria-hidden />}
        />
        <KpiTile
          label={ta("admin.money.payouts.kpi.held")}
          value={moneyShort(r.totals.heldPaise)}
          hint={ta("admin.money.payouts.kpi.heldHint")}
          tone={r.totals.heldPaise > 0 ? "warning" : "neutral"}
        />
        <KpiTile
          label={ta("admin.money.payouts.kpi.window")}
          value={moneyShort(r.totals.inWindowPaise)}
          hint={ta("admin.money.payouts.kpi.windowHint")}
        />
        <KpiTile
          label={ta("admin.money.payouts.kpi.owed")}
          value={moneyShort(r.totals.owedNowPaise)}
          hint={ta("admin.money.payouts.kpi.owedHint")}
          icon={<Bank size={14} aria-hidden />}
        />
      </KpiRow>
      <p className="mb-4 text-caption text-ink-3">
        {ta("admin.money.payouts.rules", {
          cutoff: dateTime(r.cutoffAt),
          min: money(r.minPayoutPaise),
        })}
      </p>
      <DataTable
        id="money-upcoming"
        caption={ta("admin.money.payouts.caption")}
        path={PATH}
        params={params}
        tabs={viewTabs}
        search={{ placeholder: ta("admin.money.payouts.search") }}
        filters={[
          {
            type: "select",
            key: "show",
            label: ta("admin.money.payouts.show"),
            options: SHOWS.filter((s) => s !== "all").map((s) => ({
              value: s,
              label: ta(`admin.money.payouts.show.${s}` as AdminKey),
            })),
          },
        ]}
        views={false}
        columns={[
          { key: "shop", header: ta("admin.money.payouts.col.shop"), primary: true },
          { key: "account", header: ta("admin.money.payouts.col.account"), hidden: true },
          { key: "due", header: ta("admin.money.payouts.col.due"), numeric: true },
          { key: "window", header: ta("admin.money.payouts.col.window"), numeric: true },
          { key: "held", header: ta("admin.money.payouts.col.held"), numeric: true },
          {
            key: "adjustments",
            header: ta("admin.money.payouts.col.adjustments"),
            numeric: true,
          },
          { key: "status", header: ta("admin.money.payouts.col.status") },
        ]}
        rows={rows}
        empty={{
          icon: <Wallet size={40} aria-hidden />,
          title: ta("admin.money.payouts.empty"),
          body: ta("admin.money.payouts.emptyBody"),
        }}
      />
    </>
  );
}

// Runs --------------------------------------------------------------------------------------------------------------

async function Runs({
  params,
  viewTabs,
}: {
  params: Record<string, string | undefined>;
  viewTabs: ReactNode;
}) {
  const status = PAYOUT_RUN_STATUSES.find((s) => s === params.status);
  const page = pageOf(params.page);
  const r = await (await userApi()).admin.money.runs({ status, page, pageSize: 25 });

  const rows: Row[] = r.items.map((x) => ({
    id: x.id,
    href: `/money/payouts/runs/${x.id}`,
    label: x.runNo,
    tone:
      x.status === "failed" ? "danger" : x.status === "pending_approval" ? "warning" : undefined,
    cells: {
      run: (
        <span className="flex flex-wrap items-center gap-2">
          <Link
            href={`/money/payouts/runs/${x.id}`}
            className="num font-semibold text-navy hover:underline"
          >
            {x.runNo}
          </Link>
          <RunChip status={x.status} />
        </span>
      ),
      provider: providerLabel(x.provider),
      payouts: <span className="num">{x.payoutCount}</span>,
      total: <Amount paise={x.totalPaise} strong />,
      result: (
        <span className="num whitespace-nowrap">
          {ta("admin.money.payouts.runs.result", { paid: x.paidCount, failed: x.failedCount })}
        </span>
      ),
      created: (
        <Stack
          main={<span className="num">{dateShort(x.createdAt)}</span>}
          sub={x.createdBy ?? ta("admin.money.common.system")}
        />
      ),
      approved: x.approvedBy ?? <span className="text-ink-3">—</span>,
    },
  }));

  return (
    <>
      <Header />
      <DataTable
        id="money-runs"
        caption={ta("admin.money.payouts.runs.caption")}
        path={PATH}
        params={params}
        tabs={
          <>
            {viewTabs}
            <div className="mt-1">
              <FilterTabs
                label={ta("admin.money.payouts.runs.tabs")}
                tabs={[undefined, ...PAYOUT_RUN_STATUSES].map((s) => ({
                  href: withParams(PATH, { view: "runs" }, { status: s }),
                  label: s
                    ? ta(`admin.money.runStatus.${s}` as AdminKey)
                    : ta("admin.money.payouts.runs.tab.all"),
                  current: status === s,
                }))}
              />
            </div>
          </>
        }
        views={false}
        columns={[
          { key: "run", header: ta("admin.money.payouts.runs.col.run"), primary: true },
          { key: "provider", header: ta("admin.money.payouts.runs.col.provider") },
          { key: "payouts", header: ta("admin.money.payouts.runs.col.payouts"), numeric: true },
          { key: "total", header: ta("admin.money.payouts.runs.col.total"), numeric: true },
          { key: "result", header: ta("admin.money.payouts.runs.col.result") },
          { key: "created", header: ta("admin.money.payouts.runs.col.created") },
          { key: "approved", header: ta("admin.money.payouts.runs.col.approved"), hidden: true },
        ]}
        rows={rows}
        pagination={{ page, pageSize: 25, total: r.total }}
        empty={{
          icon: <Receipt size={40} aria-hidden />,
          title: ta("admin.money.payouts.runs.empty"),
          body: ta("admin.money.payouts.runs.emptyBody"),
        }}
      />
    </>
  );
}

// All payouts -------------------------------------------------------------------------------------------------------

async function AllPayouts({
  params,
  viewTabs,
}: {
  params: Record<string, string | undefined>;
  viewTabs: ReactNode;
}) {
  const status = PAYOUT_STATUSES.find((s) => s === params.status);
  const page = pageOf(params.page);
  const r = await (
    await userApi()
  ).admin.money.payouts({
    status,
    sellerId: uuidOr(params.seller),
    q: params.q?.slice(0, 80),
    from: isoDateOr(params.from),
    to: isoDateOr(params.to),
    page,
    pageSize: 25,
  });

  const rows: Row[] = r.items.map((p) => ({
    id: p.id,
    href: `/money/payouts/${p.id}`,
    label: p.shopName,
    tone: p.status === "failed" ? "danger" : undefined,
    cells: {
      shop: (
        <Link
          href={`/money/payouts/${p.id}`}
          className="block min-w-0 truncate font-medium text-ink hover:text-navy hover:underline"
        >
          {p.shopName}
        </Link>
      ),
      run: p.runId ? (
        <Link href={`/money/payouts/runs/${p.runId}`} className="num text-navy hover:underline">
          {p.runNo}
        </Link>
      ) : (
        <span className="text-ink-3">—</span>
      ),
      orders: <span className="num">{p.orderCount}</span>,
      net: <Amount paise={p.netPaise} strong />,
      status: <PayoutChip status={p.status} />,
      utr: p.utr ? (
        <span className="num break-all">{p.utr}</span>
      ) : (
        <span className="text-ink-3">—</span>
      ),
      when: <span className="num whitespace-nowrap">{dateShort(p.paidAt ?? p.createdAt)}</span>,
    },
  }));

  return (
    <>
      <Header />
      <DataTable
        id="money-payouts"
        caption={ta("admin.money.payouts.all.caption")}
        path={PATH}
        params={params}
        exportKind="money_payouts"
        tabs={
          <>
            {viewTabs}
            <div className="mt-1">
              <FilterTabs
                label={ta("admin.money.payouts.all.tabs")}
                tabs={[undefined, ...PAYOUT_STATUSES].map((s) => ({
                  href: withParams(
                    PATH,
                    { view: "all", q: params.q, from: params.from, to: params.to },
                    { status: s },
                  ),
                  label: s
                    ? ta(`admin.money.payoutStatus.${s}` as AdminKey)
                    : ta("admin.money.payouts.all.tab.all"),
                  current: status === s,
                }))}
              />
            </div>
          </>
        }
        search={{ placeholder: ta("admin.money.payouts.search") }}
        filters={[
          {
            type: "date-range",
            key: "dates",
            label: ta("admin.money.common.dates"),
            fromKey: "from",
            toKey: "to",
          },
        ]}
        toolbar={
          <span className="num hidden text-caption whitespace-nowrap text-ink-3 lg:inline">
            {ta("admin.money.payouts.all.totals", { amount: money(r.totals.paidPaise) })}
          </span>
        }
        columns={[
          { key: "shop", header: ta("admin.money.payouts.all.col.shop"), primary: true },
          { key: "run", header: ta("admin.money.payouts.all.col.run") },
          { key: "orders", header: ta("admin.money.payouts.all.col.orders"), numeric: true },
          { key: "net", header: ta("admin.money.payouts.all.col.net"), numeric: true },
          { key: "status", header: ta("admin.money.payouts.all.col.status") },
          { key: "utr", header: ta("admin.money.payouts.all.col.utr") },
          { key: "when", header: ta("admin.money.payouts.all.col.when") },
        ]}
        rows={rows}
        pagination={{ page, pageSize: 25, total: r.total }}
        empty={{
          icon: <Bank size={40} aria-hidden />,
          title: ta("admin.money.payouts.all.empty"),
          body: ta("admin.money.payouts.all.emptyBody"),
        }}
      />
      <p className="num mt-3 text-caption text-ink-3 lg:hidden">
        {ta("admin.money.payouts.all.totals", { amount: money(r.totals.paidPaise) })}
      </p>
    </>
  );
}
