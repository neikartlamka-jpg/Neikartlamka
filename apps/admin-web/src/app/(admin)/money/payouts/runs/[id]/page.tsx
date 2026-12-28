import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Users } from "@phosphor-icons/react/ssr";
import { DataTable, tableParams, type Row } from "@/components/data-table";
import { DetailLayout, DetailSection } from "@/components/detail-layout";
import { KpiRow, KpiTile } from "@/components/kpi";
import {
  ApproveRunButton,
  BankFileButton,
  CancelRunButton,
  PayoutRowActions,
  SendRunButton,
} from "@/components/money/payout-actions";
import { AccountCell, moneyHistory } from "@/components/money/payout-cells";
import {
  Amount,
  Notice,
  PayoutChip,
  providerLabel,
  RunChip,
  Stack,
} from "@/components/money/shared";
import { Chip } from "@/components/ui";
import { dateTime, money, moneyShort } from "@/lib/format";
import { uuidOr } from "@/lib/inventory";
import { can } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.money.payouts.view.runs") };

export default async function PayoutRunPage({
  params,
  searchParams,
}: PageProps<"/money/payouts/runs/[id]">) {
  const id = uuidOr((await params).id);
  if (!id) notFound();
  const staff = await requirePermission("money.view");
  const run = await (await userApi()).admin.money.run({ id }).catch(() => null);
  if (!run) notFound();
  const manager = can(staff, "money.manage");
  const table = tableParams(await searchParams);
  const bankFile = run.provider === "bank_file";
  const live = run.status === "approved" || run.status === "processing" || run.status === "failed";
  const pendingSends = run.payouts.some(
    (p) => p.status === "scheduled" || p.status === "processing",
  );

  const primary = !manager ? undefined : run.status === "draft" ? (
    <ApproveRunButton
      id={run.id}
      runNo={run.runNo}
      totalPaise={run.totalPaise}
      count={run.payoutCount}
      limitPaise={run.limitPaise}
    />
  ) : bankFile && live ? (
    <BankFileButton id={run.id} />
  ) : run.status === "approved" ? (
    <SendRunButton id={run.id} runNo={run.runNo} mode="send" />
  ) : run.status === "processing" && pendingSends ? (
    <SendRunButton id={run.id} runNo={run.runNo} mode="check" />
  ) : run.status === "failed" ? (
    <SendRunButton id={run.id} runNo={run.runNo} mode="retry" />
  ) : undefined;

  const actions =
    manager && (run.status === "draft" || run.status === "pending_approval") ? (
      <CancelRunButton id={run.id} runNo={run.runNo} />
    ) : undefined;

  const who = run.createdBy
    ? ta("admin.money.run.byName", { name: run.createdBy })
    : ta("admin.money.run.byAuto");

  const rows: Row[] = run.payouts.map((p) => ({
    id: p.id,
    href: `/money/payouts/${p.id}`,
    label: p.shopName,
    tone: p.status === "failed" ? "danger" : undefined,
    cells: {
      shop: (
        <Stack
          main={
            <Link
              href={`/money/payouts/${p.id}`}
              className="font-medium text-ink hover:text-navy hover:underline"
            >
              {p.shopName}
            </Link>
          }
          sub={p.failureReason ?? undefined}
        />
      ),
      account: <AccountCell account={p.account} />,
      orders: <span className="num">{p.orderCount}</span>,
      gross: <Amount paise={p.grossPaise} />,
      commission: <Amount paise={-p.commissionPaise} />,
      taxes: <Amount paise={-p.taxesPaise} />,
      adjustments: p.adjustmentsPaise ? (
        <Amount paise={p.adjustmentsPaise} signed />
      ) : (
        <span className="text-ink-3">—</span>
      ),
      net: <Amount paise={p.netPaise} strong />,
      status: (
        <span className="flex flex-col items-start gap-0.5">
          <PayoutChip status={p.status} />
          {p.utr ? <span className="num text-caption break-all text-ink-3">{p.utr}</span> : null}
        </span>
      ),
      actions: manager ? (
        <PayoutRowActions
          payoutId={p.id}
          status={p.status}
          provider={run.provider}
          shop={p.shopName}
          netPaise={p.netPaise}
        />
      ) : null,
    },
  }));

  return (
    <DetailLayout
      crumbs={[
        { label: ta("admin.money.overview.title"), href: "/money" },
        { label: ta("admin.money.payouts.title"), href: "/money/payouts?view=runs" },
      ]}
      title={<span className="num">{run.runNo}</span>}
      meta={
        <>
          <RunChip status={run.status} />
          <Chip tone={run.provider === "simulator" ? "warning" : "neutral"}>
            {providerLabel(run.provider)}
          </Chip>
        </>
      }
      description={ta("admin.money.run.desc", { date: dateTime(run.createdAt), who })}
      primaryAction={primary}
      actions={actions}
      summary={
        <div className="flex flex-col gap-4">
          <KpiRow>
            <KpiTile
              label={ta("admin.money.run.kpi.total")}
              value={moneyShort(run.totalPaise)}
              hint={ta("admin.money.run.kpi.cutoff", { date: dateTime(run.cutoffAt) })}
            />
            <KpiTile
              label={ta("admin.money.run.kpi.payouts")}
              value={run.payoutCount.toLocaleString("en-IN")}
            />
            <KpiTile
              label={ta("admin.money.run.kpi.paid")}
              value={run.paidCount.toLocaleString("en-IN")}
              tone={run.paidCount > 0 ? "success" : "neutral"}
            />
            <KpiTile
              label={ta("admin.money.run.kpi.failed")}
              value={run.failedCount.toLocaleString("en-IN")}
              tone={run.failedCount > 0 ? "danger" : "neutral"}
            />
          </KpiRow>
          {run.status === "pending_approval" && run.approval ? (
            <Notice tone="warning">
              {ta("admin.money.run.pending", {
                name: run.approval.requestedBy ?? ta("admin.history.someone"),
              })}{" "}
              {ta("admin.money.run.pendingExpires", { date: dateTime(run.approval.expiresAt) })}{" "}
              {can(staff, "approvals.decide") ? (
                <Link href="/approvals" className="font-medium text-navy underline">
                  {ta("admin.money.common.approvalsInbox")}
                </Link>
              ) : null}
            </Notice>
          ) : run.status === "draft" ? (
            <Notice tone={run.needsSecondApprover ? "warning" : "info"}>
              {run.needsSecondApprover
                ? ta("admin.money.run.needsSecond", { limit: money(run.limitPaise) })
                : ta("admin.money.run.underLimit", { limit: money(run.limitPaise) })}
            </Notice>
          ) : bankFile && live ? (
            <Notice>{ta("admin.money.run.bankFileHint")}</Notice>
          ) : null}
          {run.note ? (
            <p className="text-body-sm break-words text-ink-2">
              <span className="font-medium text-ink">{ta("admin.money.run.note.label")}:</span>{" "}
              {run.note}
            </p>
          ) : null}
        </div>
      }
      history={moneyHistory(run.history)}
    >
      <DetailSection
        title={ta("admin.money.run.payoutsTitle")}
        flush
        className="[&_[data-density]]:rounded-none [&_[data-density]]:border-0"
      >
        <DataTable
          id="money-run-payouts"
          caption={ta("admin.money.run.caption")}
          path={`/money/payouts/runs/${run.id}`}
          params={table}
          views={false}
          columns={[
            { key: "shop", header: ta("admin.money.run.col.shop"), primary: true },
            { key: "account", header: ta("admin.money.payouts.col.account"), hidden: true },
            { key: "orders", header: ta("admin.money.run.col.orders"), numeric: true },
            { key: "gross", header: ta("admin.money.run.col.gross"), numeric: true, hidden: true },
            {
              key: "commission",
              header: ta("admin.money.run.col.commission"),
              numeric: true,
              hidden: true,
            },
            { key: "taxes", header: ta("admin.money.run.col.taxes"), numeric: true, hidden: true },
            { key: "adjustments", header: ta("admin.money.run.col.adjustments"), numeric: true },
            { key: "net", header: ta("admin.money.run.col.net"), numeric: true },
            { key: "status", header: ta("admin.money.run.col.status") },
            ...(manager
              ? [
                  {
                    key: "actions",
                    header: ta("admin.money.run.col.actions"),
                    srOnlyHeader: true,
                    card: "full" as const,
                    hideable: false,
                  },
                ]
              : []),
          ]}
          rows={rows}
          empty={{
            icon: <Users size={40} aria-hidden />,
            title: ta("admin.money.run.empty"),
            body: ta("admin.money.run.emptyBody"),
          }}
        />
      </DetailSection>
    </DetailLayout>
  );
}
