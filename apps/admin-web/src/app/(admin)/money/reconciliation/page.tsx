import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle, Info } from "@phosphor-icons/react/ssr";
import { MONEY_RECON_SOURCES, MONEY_RECON_STATUSES } from "@toumun/contracts";
import { DataTable, tableParams } from "@/components/data-table";
import { MoneyNav } from "@/components/money/money-nav";
import { CheckNowButton, ResolveButtons } from "@/components/money/recon-actions";
import { Stack, pageOf, signedMoney } from "@/components/money/shared";
import { Chip, FilterTabs, PageHeader, withParams } from "@/components/ui";
import { ago, dateTime, money } from "@/lib/format";
import { can } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.money.recon.title") };

const PATH = "/money/reconciliation";
const PAGE_SIZE = 25;
const STATUS_TONE = { open: "warning", resolved: "success", ignored: "neutral" } as const;

export default async function ReconciliationPage({
  searchParams,
}: PageProps<"/money/reconciliation">) {
  const staff = await requirePermission("money.view");
  const manage = can(staff, "money.manage");
  const params = tableParams(await searchParams);
  const status = MONEY_RECON_STATUSES.find((s) => s === params.status) ?? "open";
  const source = MONEY_RECON_SOURCES.find((s) => s === params.source);
  const page = pageOf(params.page);
  const r = await (
    await userApi()
  ).admin.money.reconciliation({ status, source, page, pageSize: PAGE_SIZE });

  return (
    <>
      <PageHeader
        title={ta("admin.money.recon.title")}
        description={ta("admin.money.recon.desc")}
        crumbs={[{ label: ta("admin.route.money.title"), href: "/money" }]}
        meta={
          <span className="num text-body-sm text-ink-3">
            {r.lastRunAt
              ? ta("admin.money.recon.lastRun", { when: ago(r.lastRunAt) })
              : ta("admin.money.recon.neverRun")}
          </span>
        }
        actions={manage ? <CheckNowButton /> : undefined}
      />
      <MoneyNav current="reconciliation" />

      <div className="mb-4 flex items-start gap-2.5 rounded-md border border-line bg-surface px-4 py-3 text-body-sm">
        <Info size={18} aria-hidden className="mt-0.5 shrink-0 text-navy" />
        <p className="min-w-0">
          <span className="font-medium text-ink">{ta(`admin.money.recon.mode.${r.mode}`)}</span>
          {r.mode === "recorded" ? (
            <span className="text-ink-2"> · {ta("admin.money.recon.mode.recordedHint")}</span>
          ) : null}
        </p>
      </div>

      <DataTable
        id="money-reconciliation"
        caption={ta("admin.money.recon.caption")}
        path={PATH}
        params={params}
        exportKind="money_reconciliation"
        tabs={
          <FilterTabs
            label={ta("admin.money.recon.tabs")}
            tabs={MONEY_RECON_STATUSES.map((s) => ({
              href: withParams(PATH, { source }, { status: s === "open" ? undefined : s }),
              label: ta(`admin.money.recon.status.${s}`),
              count: r.counts[s] ?? 0,
              current: status === s,
              urgent: s === "open",
            }))}
          />
        }
        filters={[
          {
            type: "select",
            key: "source",
            label: ta("admin.money.recon.sourceFilter"),
            options: MONEY_RECON_SOURCES.map((s) => ({
              value: s,
              label: ta(`admin.money.recon.source.${s}`),
            })),
          },
        ]}
        columns={[
          { key: "what", header: ta("admin.money.recon.col.what"), primary: true },
          { key: "ref", header: ta("admin.money.recon.col.ref") },
          { key: "amounts", header: ta("admin.money.recon.col.amounts"), numeric: true },
          { key: "seen", header: ta("admin.money.recon.col.seen") },
          ...(status === "open"
            ? manage
              ? [
                  {
                    key: "actions",
                    header: ta("admin.money.recon.col.actions"),
                    card: "full" as const,
                    srOnlyHeader: true,
                  },
                ]
              : []
            : [{ key: "outcome", header: ta("admin.money.recon.col.outcome") }]),
        ]}
        rows={r.items.map((x) => {
          const diff =
            x.expectedPaise !== null && x.actualPaise !== null
              ? x.actualPaise - x.expectedPaise
              : null;
          return {
            id: x.id,
            label: ta(`admin.money.recon.kind.${x.kind}`),
            tone: x.status === "open" ? ("warning" as const) : undefined,
            cells: {
              what: (
                <span className="max-w-xl block min-w-0">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-ink">
                      {ta(`admin.money.recon.kind.${x.kind}`)}
                    </span>
                    <Chip tone="neutral">{ta(`admin.money.recon.source.${x.source}`)}</Chip>
                  </span>
                  <span className="mt-0.5 block text-caption break-words text-ink-2">
                    {x.summary}
                  </span>
                </span>
              ),
              ref: (
                <Stack
                  main={<code className="font-mono text-caption break-all">{x.providerRef}</code>}
                  sub={
                    x.orderId ? (
                      <Link href={`/orders/${x.orderId}`} className="text-navy hover:underline">
                        {ta("admin.money.recon.order", { orderNo: x.orderNo ?? "" })}
                      </Link>
                    ) : x.payoutId ? (
                      <Link
                        href={`/money/payouts/${x.payoutId}`}
                        className="text-navy hover:underline"
                      >
                        {ta("admin.money.recon.payout")}
                      </Link>
                    ) : undefined
                  }
                />
              ),
              amounts:
                x.expectedPaise === null && x.actualPaise === null ? (
                  <span className="text-ink-3">—</span>
                ) : (
                  <span className="num block text-right whitespace-nowrap">
                    {x.expectedPaise !== null ? (
                      <span className="block">
                        {ta("admin.money.recon.expected", { amount: money(x.expectedPaise) })}
                      </span>
                    ) : null}
                    {x.actualPaise !== null ? (
                      <span className="block">
                        {ta("admin.money.recon.actual", { amount: money(x.actualPaise) })}
                      </span>
                    ) : null}
                    {diff ? (
                      <span
                        className={`block text-caption font-medium ${diff < 0 ? "text-danger" : "text-warning"}`}
                      >
                        {ta("admin.money.recon.difference", { amount: signedMoney(diff) })}
                      </span>
                    ) : null}
                  </span>
                ),
              seen: (
                <Stack
                  main={<span className="num">{dateTime(x.detectedAt)}</span>}
                  sub={
                    x.lastSeenAt !== x.detectedAt
                      ? ta("admin.money.recon.lastSeen", { when: ago(x.lastSeenAt) })
                      : undefined
                  }
                />
              ),
              actions: x.status === "open" && manage ? <ResolveButtons id={x.id} /> : null,
              outcome: (
                <span className="max-w-xs block min-w-0">
                  <Chip tone={STATUS_TONE[x.status]}>
                    {ta(`admin.money.recon.status.${x.status}`)}
                  </Chip>
                  {x.resolvedAt ? (
                    <span className="mt-1 block text-caption text-ink-3">
                      {ta("admin.money.recon.resolvedBy", {
                        status: ta(`admin.money.recon.status.${x.status}`),
                        name: x.resolvedBy ?? ta("admin.money.common.system"),
                        when: dateTime(x.resolvedAt),
                      })}
                    </span>
                  ) : null}
                  {x.resolutionNote ? (
                    <span className="mt-0.5 block text-caption break-words text-ink-2">
                      {x.resolutionNote}
                    </span>
                  ) : null}
                </span>
              ),
            },
          };
        })}
        pagination={{ page, pageSize: PAGE_SIZE, total: r.total }}
        empty={
          status === "open"
            ? {
                icon: <CheckCircle size={40} aria-hidden />,
                title: ta("admin.money.recon.empty"),
                body: ta("admin.money.recon.emptyBody"),
              }
            : {
                title: ta("admin.money.recon.emptyClosed"),
                body: ta("admin.money.recon.emptyClosedBody"),
              }
        }
      />
    </>
  );
}
