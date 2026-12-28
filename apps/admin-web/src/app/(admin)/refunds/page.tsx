import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUUpLeft, Plus } from "@phosphor-icons/react/ssr";
import { REFUND_STATUSES } from "@toumun/contracts";
import { buttonClass } from "@toumun/ui-web";
import { DataTable, tableParams, type Row } from "@/components/data-table";
import { RefundDecision } from "@/components/decision-actions";
import { HelpLink } from "@/components/help-link";
import { Chip, FilterTabs, PageHeader, withParams } from "@/components/ui";
import { dateTime, money, titleCase } from "@/lib/format";
import { rich } from "@/lib/rich";
import { can, routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { getStaff } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.nav.refunds") };

const STATUSES = REFUND_STATUSES;
const LABEL = {
  awaiting_approval: ta("admin.refunds.status.awaitingApproval"),
  pending: ta("admin.refunds.status.pending"),
  processed: ta("admin.refunds.status.processed"),
  failed: ta("admin.refunds.status.failed"),
  rejected: ta("admin.refunds.status.rejected"),
};
const TONE = {
  awaiting_approval: "warning",
  pending: "info",
  processed: "success",
  failed: "danger",
  rejected: "neutral",
} as const;

export default async function RefundsPage({ searchParams }: PageProps<"/refunds">) {
  const staff = await getStaff();
  const params = tableParams(await searchParams);
  const status = STATUSES.find((s) => s === params.status);
  const r = await (await userApi()).admin.refunds({ status });
  const total = STATUSES.reduce((n, s) => n + (r.counts[s] ?? 0), 0);
  const approver = can(staff, "refunds.approve");

  const rows: Row[] = r.items.map((x) => ({
    id: x.id,
    href: `/orders/${x.orderId}`,
    label: x.subOrderNo,
    tone:
      x.status === "failed" ? "danger" : x.status === "awaiting_approval" ? "warning" : undefined,
    cells: {
      order: (
        <span className="block whitespace-nowrap">
          <Link
            href={`/orders/${x.orderId}`}
            className="num font-medium hover:text-navy hover:underline"
          >
            {x.subOrderNo}
          </Link>
          <span className="block text-caption text-ink-3">{dateTime(x.createdAt)}</span>
        </span>
      ),
      customer: (
        <span className="block min-w-0">
          <span className="block truncate">{x.customerName}</span>
          <span className="block truncate text-caption text-ink-3">{x.storeName}</span>
        </span>
      ),
      reason: (
        <span className="block max-w-72 min-w-0 text-ink-2">
          <span className="line-clamp-2 break-words">{x.reason}</span>
          <span className="block text-caption text-ink-3">
            {ta("admin.refunds.to", {
              method:
                x.method === "source" ? ta("admin.refunds.originalPayment") : titleCase(x.method),
            })}
            {x.initiatedBy ? ` · ${ta("admin.orders.refund.by", { name: x.initiatedBy })}` : ""}
          </span>
          {x.method === "upi" && x.status === "awaiting_approval" ? (
            <span className="block text-caption text-ink-3">
              {rich(ta("admin.refunds.cashHint"), {
                returns: (
                  <Link href="/returns?status=received" className="underline hover:text-navy">
                    {ta("admin.nav.returns")}
                  </Link>
                ),
              })}
            </span>
          ) : null}
        </span>
      ),
      status: (
        <span className="block">
          <Chip tone={TONE[x.status]}>{LABEL[x.status]}</Chip>
          {x.status === "awaiting_approval" && x.approvalId ? (
            <span className="mt-1 block text-caption text-ink-3">
              {ta("admin.refunds.secondPerson")}
            </span>
          ) : null}
          {x.decidedAt ? (
            <span className="mt-1 block text-caption text-ink-3">
              {ta(x.decidedBy ? "admin.refunds.decidedBy" : "admin.refunds.decided", {
                verdict:
                  x.status === "rejected"
                    ? ta("admin.returns.decision.rejected")
                    : ta("admin.refunds.approved"),
                by: x.decidedBy ?? "",
                date: dateTime(x.decidedAt),
              })}
            </span>
          ) : null}
          {x.decisionNote ? (
            <span className="mt-0.5 line-clamp-2 block max-w-56 text-caption break-words text-ink-2">
              “{x.decisionNote}”
            </span>
          ) : null}
          {x.providerRefundId ? (
            <span className="font-mono mt-0.5 block text-micro break-all text-ink-3">
              {ta("admin.orders.refund.cashfreeId", { id: x.providerRefundId })}
            </span>
          ) : null}
        </span>
      ),
      amount: <span className="num font-medium">{money(x.amountPaise)}</span>,
      actions:
        x.status === "awaiting_approval" && approver ? (
          <span className="flex justify-end gap-1.5 max-md:justify-start">
            <RefundDecision
              id={x.id}
              amount={money(x.amountPaise)}
              order={x.subOrderNo}
              manual={x.method !== "source"}
            />
          </span>
        ) : null,
    },
  }));

  return (
    <>
      <PageHeader
        {...routeHeader("refunds")}
        meta={
          <>
            {r.awaitingPaise ? (
              <Chip tone="warning">
                {ta("admin.refunds.awaitingTotal", { amount: money(r.awaitingPaise) })}
              </Chip>
            ) : r.pendingPaise ? (
              <Chip tone="info">
                {ta("admin.refunds.pendingTotal", { amount: money(r.pendingPaise) })}
              </Chip>
            ) : null}
            <HelpLink article="refunds" topic={ta("admin.nav.refunds")} />
          </>
        }
        actions={
          can(staff, "refunds.create") ? (
            <Link href="/refunds/new" className={buttonClass({ variant: "secondary" })}>
              <Plus size={18} aria-hidden />
              {ta("admin.quick.refundOrder")}
            </Link>
          ) : null
        }
      />
      <DataTable
        id="refunds"
        caption={ta("admin.nav.refunds")}
        path="/refunds"
        params={params}
        views={false}
        tabs={
          <FilterTabs
            label={ta("admin.refunds.statusFilter")}
            tabs={[undefined, ...STATUSES].map((t) => ({
              href: withParams("/refunds", {}, { status: t }),
              label: t ? LABEL[t] : ta("admin.orders.quick.all"),
              count: t ? (r.counts[t] ?? 0) : total,
              current: status === t,
              urgent: t === "failed" || t === "awaiting_approval",
            }))}
          />
        }
        columns={[
          { key: "order", header: ta("admin.orders.col.order"), primary: true },
          { key: "customer", header: ta("admin.orders.col.customer") },
          { key: "reason", header: ta("admin.common.reason") },
          { key: "status", header: ta("admin.orders.col.status") },
          { key: "amount", header: ta("admin.refunds.col.amount"), numeric: true },
          ...(approver
            ? [
                {
                  key: "actions",
                  header: ta("admin.refunds.col.decision"),
                  srOnlyHeader: true,
                  card: "full" as const,
                  hideable: false,
                  align: "right" as const,
                },
              ]
            : []),
        ]}
        rows={rows}
        empty={{
          title: ta("admin.refunds.empty"),
          body:
            status === "awaiting_approval"
              ? ta("admin.refunds.emptyAwaiting")
              : ta("admin.refunds.emptyBody"),
          icon: <ArrowUUpLeft size={40} aria-hidden />,
        }}
      />
    </>
  );
}
