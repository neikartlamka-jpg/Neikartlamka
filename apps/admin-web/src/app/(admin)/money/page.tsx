import { ta, type AdminKey } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle,
  HandCoins,
  Warning,
  WarningCircle,
} from "@phosphor-icons/react/ssr";
import { buttonClass, cn } from "@toumun/ui-web";
import { KpiRow, KpiTile } from "@/components/kpi";
import { MoneyNav } from "@/components/money/money-nav";
import { Notice, providerLabel, RunChip } from "@/components/money/shared";
import { ReportChart } from "@/components/reports-chart";
import { Chip, PageHeader, Panel } from "@/components/ui";
import { date, money, moneyShort } from "@/lib/format";
import { can } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.route.money.title") };

const WEEKDAY = (n: number) => ta(`admin.set.money.weekday.${n}` as AdminKey);

/** Money overview (phase2plan.md 4.8): what we owe, what came in, what needs a person, and the next payout. */
export default async function MoneyOverviewPage() {
  const staff = await requirePermission("money.view");
  const manage = can(staff, "money.manage");
  const o = await (await userApi()).admin.money.overview({});

  const attention: { key: string; text: string; href: string; tone: "warning" | "danger" }[] = [];
  if (!o.ledgerBalanced)
    attention.push({
      key: "ledger",
      text: ta("admin.money.overview.attention.ledger"),
      href: "/money/ledger",
      tone: "danger",
    });
  if (o.pendingApprovals.payoutRuns)
    attention.push({
      key: "runs",
      text: ta("admin.money.overview.attention.runs", { count: o.pendingApprovals.payoutRuns }),
      href: "/approvals",
      tone: "warning",
    });
  if (o.pendingApprovals.adjustments)
    attention.push({
      key: "adj",
      text: ta("admin.money.overview.attention.adjustments", {
        count: o.pendingApprovals.adjustments,
      }),
      href: "/money/adjustments?view=adjustments",
      tone: "warning",
    });
  if (o.openReconciliation)
    attention.push({
      key: "recon",
      text: ta("admin.money.overview.attention.recon", { count: o.openReconciliation }),
      href: "/money/reconciliation",
      tone: "warning",
    });
  if (o.refundsAwaiting)
    attention.push({
      key: "refunds",
      text: ta("admin.money.overview.attention.refunds", { count: o.refundsAwaiting }),
      href: "/refunds?status=awaiting_approval",
      tone: "warning",
    });
  if (o.codWithRidersPaise > 0)
    attention.push({
      key: "cod",
      text: ta("admin.money.overview.attention.cod", { amount: money(o.codWithRidersPaise) }),
      href: "/money/cod",
      tone: "warning",
    });

  const runAction = o.openRun ? (
    <Link
      href={`/money/payouts/runs/${o.openRun.id}`}
      className={buttonClass({ variant: "primary" })}
    >
      {ta("admin.money.overview.openRun", { runNo: o.openRun.runNo })}
    </Link>
  ) : manage ? (
    <Link href="/money/payouts" className={buttonClass({ variant: "primary" })}>
      <HandCoins size={18} aria-hidden />
      {ta("admin.money.overview.runPayouts")}
    </Link>
  ) : null;

  const trend = o.trend.map((t) => ({ date: t.date, value: t.onlinePaise + t.codPaise }));
  const online14 = o.trend.reduce((s, t) => s + t.onlinePaise, 0);
  const cod14 = o.trend.reduce((s, t) => s + t.codPaise, 0);

  return (
    <>
      <PageHeader
        title={ta("admin.money.overview.title")}
        description={ta("admin.money.overview.desc")}
        actions={runAction}
      />
      <MoneyNav current="overview" />
      {!manage ? <Notice>{ta("admin.money.common.readOnly")}</Notice> : null}

      <KpiRow className="mb-5 lg:grid-cols-3 2xl:grid-cols-6">
        <KpiTile
          label={ta("admin.money.overview.kpi.owed")}
          value={moneyShort(o.owedToSellersPaise)}
          hint={ta("admin.money.overview.kpi.owedHint")}
          href="/money/payouts"
        />
        <KpiTile
          label={ta("admin.money.overview.kpi.due")}
          value={moneyShort(o.eligibleNowPaise)}
          hint={ta("admin.money.overview.kpi.dueHint", { count: o.eligibleSellers })}
          href="/money/payouts"
        />
        <KpiTile
          label={ta("admin.money.overview.kpi.held")}
          value={moneyShort(o.onHoldPaise)}
          hint={ta("admin.money.overview.kpi.heldHint", { count: o.heldSellers })}
          tone={o.heldSellers ? "warning" : "neutral"}
          href="/money/adjustments"
        />
        <KpiTile
          label={ta("admin.money.overview.kpi.collected")}
          value={moneyShort(o.collected7dPaise)}
          delta={{ now: o.collected7dPaise, before: o.collectedPrev7dPaise }}
          period={ta("admin.money.overview.kpi.period")}
          href="/money/collections"
        />
        <KpiTile
          label={ta("admin.money.overview.kpi.cod")}
          value={moneyShort(o.codWithRidersPaise)}
          hint={ta("admin.money.overview.kpi.codHint")}
          href="/money/cod"
        />
        <KpiTile
          label={ta("admin.money.overview.kpi.commission")}
          value={moneyShort(o.commissionMonthPaise)}
          delta={{ now: o.commissionMonthPaise, before: o.commissionPrevMonthPaise }}
          period={ta("admin.money.overview.kpi.commissionPeriod")}
          href="/money/commission"
        />
      </KpiRow>

      <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)] lg:items-start">
        <div className="flex min-w-0 flex-col gap-5">
          <Panel title={ta("admin.money.overview.chart.title")} id="money-trend">
            <ReportChart points={trend} kind="money" name={ta("admin.money.overview.chart.name")} />
            <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-caption text-ink-3">
              <span className="num">
                {ta("admin.money.overview.chart.split", {
                  online: money(online14),
                  cod: money(cod14),
                })}
              </span>
              <span className="num">
                {ta("admin.money.overview.chart.today", { amount: money(o.collectedTodayPaise) })}
              </span>
            </p>
          </Panel>

          <Panel
            title={ta("admin.money.overview.attention.title")}
            id="money-attention"
            bodyClassName="p-0"
          >
            {attention.length === 0 ? (
              <p className="flex items-center gap-2 px-4 py-4 text-body-sm text-ink-2">
                <CheckCircle size={18} weight="fill" className="text-success" aria-hidden />
                {ta("admin.money.overview.attention.allClear")}
              </p>
            ) : (
              <ul className="divide-y divide-line">
                {attention.map((a) => (
                  <li key={a.key}>
                    <Link
                      href={a.href}
                      className="flex min-h-12 items-center gap-3 px-4 py-2.5 text-body-sm text-ink hover:bg-sunken/60"
                    >
                      {a.tone === "danger" ? (
                        <WarningCircle
                          size={18}
                          weight="fill"
                          className="shrink-0 text-danger"
                          aria-hidden
                        />
                      ) : (
                        <Warning
                          size={18}
                          weight="fill"
                          className="shrink-0 text-warning"
                          aria-hidden
                        />
                      )}
                      <span className="min-w-0 flex-1">{a.text}</span>
                      <ArrowRight size={16} className="shrink-0 text-ink-3" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <aside className="flex min-w-0 flex-col gap-5">
          <Panel title={ta("admin.money.overview.next.title")} id="money-next">
            <p className="num text-h3 font-semibold text-ink">
              {date(`${o.nextPayoutDate}T06:00:00Z`)}
            </p>
            <p className="mt-1 text-body-sm text-ink-2">
              {ta("admin.money.overview.next.rules", {
                weekday: WEEKDAY(o.payoutWeekday),
                min: money(o.minPayoutPaise),
              })}
            </p>
            <p className="mt-1 text-body-sm text-ink-2">
              {ta("admin.money.overview.next.limit", { limit: money(o.payoutRunLimitPaise) })}
            </p>
            <div className="mt-3 flex flex-col gap-2 border-t border-line pt-3 text-body-sm">
              {o.openRun ? (
                <Link
                  href={`/money/payouts/runs/${o.openRun.id}`}
                  className="flex flex-wrap items-center gap-2 text-ink hover:underline"
                >
                  <RunChip status={o.openRun.status} />
                  <span className="num">
                    {o.openRun.runNo} · {money(o.openRun.totalPaise)}
                  </span>
                </Link>
              ) : null}
              {o.lastRun ? (
                <Link
                  href={`/money/payouts/runs/${o.lastRun.id}`}
                  className="text-ink-2 hover:text-ink hover:underline"
                >
                  <span className="num">
                    {ta("admin.money.overview.next.last", {
                      runNo: o.lastRun.runNo,
                      amount: money(o.lastRun.totalPaise),
                      date: o.lastRun.completedAt
                        ? date(o.lastRun.completedAt)
                        : ta(`admin.money.runStatus.${o.lastRun.status}` as AdminKey),
                    })}
                  </span>
                </Link>
              ) : !o.openRun ? (
                <p className="text-ink-3">{ta("admin.money.overview.next.none")}</p>
              ) : null}
            </div>
          </Panel>

          <Panel title={ta("admin.money.overview.books.title")} id="money-books">
            <dl className="flex flex-col gap-3 text-body-sm">
              <div className="flex items-start justify-between gap-3">
                <dt className="text-ink-2">{ta("admin.route.ledger.title")}</dt>
                <dd>
                  {o.ledgerBalanced ? (
                    <Chip tone="success">{ta("admin.money.overview.books.balanced")}</Chip>
                  ) : (
                    <Chip tone="danger">{ta("admin.money.overview.books.unbalanced")}</Chip>
                  )}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-ink-2">{ta("admin.money.overview.books.refunds")}</dt>
                <dd className="num text-ink">{money(o.refunds7dPaise)}</dd>
              </div>
            </dl>
            <Link
              href="/money/ledger"
              className="mt-3 inline-flex min-h-11 items-center gap-1 text-body-sm font-medium text-navy hover:underline"
            >
              {ta("admin.money.overview.books.open")}
              <ArrowRight size={14} aria-hidden />
            </Link>
          </Panel>

          <Panel title={ta("admin.money.overview.providers.title")} id="money-providers">
            <dl className="flex flex-col gap-3 text-body-sm">
              {(
                [
                  ["payments", o.providers.payments],
                  ["payouts", o.providers.payouts],
                ] as const
              ).map(([k, on]) => (
                <div key={k} className="flex items-start justify-between gap-3">
                  <dt className="text-ink-2">{ta(`admin.money.overview.providers.${k}`)}</dt>
                  <dd>
                    <Chip tone={on ? "success" : "neutral"}>
                      {on
                        ? ta("admin.money.overview.providers.on", {
                            mode: ta(`admin.money.overview.providers.${o.providers.mode}`),
                          })
                        : ta("admin.money.overview.providers.off")}
                    </Chip>
                  </dd>
                </div>
              ))}
            </dl>
            {!o.providers.payouts ? (
              <p className={cn("mt-3 text-caption text-ink-3")}>
                {ta("admin.money.overview.providers.offHint")}
                {o.providers.testMode
                  ? ` ${providerLabel("simulator")}: ${ta("admin.money.common.testModeHint")}`
                  : ""}
              </p>
            ) : null}
          </Panel>
        </aside>
      </div>
    </>
  );
}
