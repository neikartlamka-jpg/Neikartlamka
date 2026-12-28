import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUUpLeft } from "@phosphor-icons/react/ssr";
import { buttonClass } from "@toumun/ui-web";
import { DataTable, tableParams } from "@/components/data-table";
import { MoneyNav } from "@/components/money/money-nav";
import { Amount, pageOf, Stack } from "@/components/money/shared";
import { Chip, FilterTabs, PageHeader, withParams } from "@/components/ui";
import { dateTime, money } from "@/lib/format";
import { can } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.money.refunds.title") };

const PATH = "/money/refunds";
const STATUSES = ["awaiting_approval", "pending", "processed", "failed", "rejected"] as const;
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
const isDate = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

/**
 * Every refund record and its bank status (phase2plan.md 4.8). Deciding refunds stays on /refunds (one place for
 * approvals); this page is the money view of them.
 */
export default async function MoneyRefundsPage({ searchParams }: PageProps<"/money/refunds">) {
  const staff = await requirePermission("money.view");
  const params = tableParams(await searchParams);
  const status = STATUSES.find((s) => s === params.status);
  const page = pageOf(params.page);
  const q = params.q?.trim().slice(0, 80) || undefined;
  const r = await (
    await userApi()
  ).admin.money.refunds({
    status,
    q,
    from: isDate(params.from),
    to: isDate(params.to),
    page,
    pageSize: 25,
  });
  const decide = can(staff, "refunds.create") ? (
    <Link
      href="/refunds?status=awaiting_approval"
      className={buttonClass({ variant: "secondary" })}
    >
      <ArrowUUpLeft size={18} aria-hidden />
      {ta("admin.money.refunds.decide")}
    </Link>
  ) : null;

  return (
    <>
      <PageHeader
        title={ta("admin.money.refunds.title")}
        description={ta("admin.money.refunds.desc")}
        crumbs={[{ label: ta("admin.route.money.title"), href: "/money" }]}
        actions={decide}
      />
      <MoneyNav current="refunds" />
      <p className="num mb-3 text-body-sm text-ink-2">
        {ta("admin.money.refunds.totals", {
          processed: money(r.totals.processedPaise),
          pending: money(r.totals.pendingPaise),
          awaiting: money(r.totals.awaitingPaise),
          failed: money(r.totals.failedPaise),
        })}
      </p>
      <DataTable
        id="money-refunds"
        caption={ta("admin.money.refunds.caption")}
        path={PATH}
        params={params}
        exportKind="money_refunds"
        search={{ placeholder: ta("admin.money.common.search") }}
        filters={[
          {
            type: "date-range",
            key: "dates",
            label: ta("admin.money.common.dates"),
            fromKey: "from",
            toKey: "to",
          },
        ]}
        tabs={
          <FilterTabs
            label={ta("admin.money.refunds.tabs")}
            tabs={[undefined, ...STATUSES].map((s) => ({
              href: withParams(PATH, params, { status: s, page: undefined }),
              label: s ? LABEL[s] : ta("admin.money.refunds.tab.all"),
              current: status === s,
            }))}
          />
        }
        columns={[
          { key: "order", header: ta("admin.money.refunds.col.order"), primary: true },
          { key: "customer", header: ta("admin.money.refunds.col.customer") },
          { key: "reason", header: ta("admin.money.refunds.col.reason") },
          { key: "method", header: ta("admin.money.refunds.col.method"), hidden: true },
          { key: "ref", header: ta("admin.money.refunds.col.ref"), hidden: true },
          { key: "status", header: ta("admin.money.refunds.col.status") },
          { key: "amount", header: ta("admin.money.refunds.col.amount"), numeric: true },
        ]}
        rows={r.items.map((x) => ({
          id: x.id,
          href: `/orders/${x.orderId}`,
          label: x.subOrderNo,
          tone:
            x.status === "failed"
              ? "danger"
              : x.status === "awaiting_approval"
                ? "warning"
                : undefined,
          cells: {
            order: (
              <Stack
                main={
                  <Link
                    href={`/orders/${x.orderId}`}
                    className="num font-medium hover:text-navy hover:underline"
                  >
                    {x.subOrderNo}
                  </Link>
                }
                sub={<span className="num">{dateTime(x.createdAt)}</span>}
              />
            ),
            customer: <Stack main={x.customerName} sub={x.shopName} className="max-w-56" />,
            reason: <span className="line-clamp-2 max-w-64 break-words">{x.reason}</span>,
            method: ta(`admin.money.refunds.method.${x.method}`),
            ref: x.providerRefundId ? (
              <span className="font-mono text-caption break-all">{x.providerRefundId}</span>
            ) : (
              <span className="text-ink-3">—</span>
            ),
            status: <Chip tone={TONE[x.status]}>{LABEL[x.status]}</Chip>,
            amount: <Amount paise={x.amountPaise} strong />,
          },
        }))}
        pagination={{ page, pageSize: 25, total: r.total }}
        empty={{
          icon: <ArrowUUpLeft size={40} aria-hidden />,
          title: ta("admin.money.refunds.empty"),
          body: ta("admin.money.refunds.emptyBody"),
        }}
      />
    </>
  );
}
