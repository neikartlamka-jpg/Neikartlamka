import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { XCircle } from "@phosphor-icons/react/ssr";
import type { CancellationRow } from "@toumun/contracts";
import { DataTable, tableParams, type Row } from "@/components/data-table";
import { HelpLink } from "@/components/help-link";
import { CancelRequestActions } from "@/components/order-flow";
import { Chip, FilterTabs, OrderChip, PageHeader, withParams } from "@/components/ui";
import { dateTime, money, time } from "@/lib/format";
import { can, routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.route.cancellations.title") };

const DECIDER: Record<string, string> = {
  seller: ta("admin.cancellations.by.seller"),
  admin: ta("admin.cancellations.by.admin"),
  system: ta("admin.cancellations.by.system"),
};

const waited = (mins: number) =>
  mins < 60
    ? ta("admin.cancellations.waitMins", { count: mins })
    : ta("admin.cancellations.waitHours", { count: Math.floor(mins / 60) });

/** What the shop has done so far, so staff decide with the shop's side in view. */
function SellerView({ c }: { c: CancellationRow }) {
  const v = c.sellerView;
  const steps = [
    v.packedAt ? ta("admin.cancellations.packedAt", { time: time(v.packedAt) }) : null,
    v.readyAt ? ta("admin.cancellations.readyAt", { time: time(v.readyAt) }) : null,
    v.riderAssigned ? ta("admin.cancellations.riderOnWay") : null,
  ].filter(Boolean);
  return (
    <span className="block min-w-0 text-caption text-ink-2">
      {steps.length ? steps.join(" · ") : ta("admin.cancellations.notPacked")}
      {v.decidedBy ? (
        <span className="mt-0.5 block text-ink-3">
          {ta("admin.cancellations.decidedBy", {
            who: DECIDER[v.decidedBy] ?? v.decidedBy,
            date: v.decidedAt ? dateTime(v.decidedAt) : "",
          })}
        </span>
      ) : null}
      {v.decisionNote ? (
        <span className="mt-0.5 line-clamp-2 block break-words">“{v.decisionNote}”</span>
      ) : null}
    </span>
  );
}

export default async function CancellationsPage({
  searchParams,
}: PageProps<"/orders/cancellations">) {
  const staff = await requirePermission("orders.view");
  const params = tableParams(await searchParams);
  const decision = params.tab === "decided" ? "decided" : "pending";
  const page = Math.min(1000, Math.max(1, Number(params.page) || 1));
  const r = await (
    await userApi()
  ).admin.orderActions.cancellations({ decision, page, pageSize: 25 });
  const manage = can(staff, "orders.manage");

  const rows: Row[] = r.items.map((c) => ({
    id: c.sellerOrderId,
    href: `/orders/${c.orderId}`,
    label: c.subOrderNo,
    tone: decision === "pending" && c.minutesWaiting >= 30 ? "warning" : undefined,
    cells: {
      order: (
        <span className="block min-w-0">
          <Link
            href={`/orders/${c.orderId}`}
            className="num font-medium text-ink hover:text-navy hover:underline"
          >
            {c.subOrderNo}
          </Link>
          <span className="block truncate text-caption text-ink-3">
            {c.storeName} · {ta("admin.orders.itemCount", { count: c.itemCount })}
          </span>
        </span>
      ),
      customer: (
        <span className="block min-w-0">
          <span className="block truncate">
            {c.customerName || ta("admin.orders.customer.noName")}
          </span>
          <span className="block text-caption text-ink-3">
            {c.paymentMethod === "cod" ? ta("admin.orders.pay.cod") : ta("admin.orders.pay.online")}{" "}
            · <span className="num">{money(c.totalPaise)}</span>
          </span>
        </span>
      ),
      reason: (
        <span className="block min-w-0">
          <span className="line-clamp-2 block break-words">
            {c.reason || ta("admin.cancellations.noReason")}
          </span>
          <span className="block text-caption text-ink-3">
            {c.requestedAt ? dateTime(c.requestedAt) : ""}
            {decision === "pending" ? ` · ${waited(c.minutesWaiting)}` : ""}
          </span>
        </span>
      ),
      status: (
        <span className="flex flex-wrap gap-1">
          <OrderChip status={c.status} />
          {c.decision === "approved" ? (
            <Chip tone="success">{ta("admin.cancellations.approved")}</Chip>
          ) : c.decision === "rejected" ? (
            <Chip tone="neutral">{ta("admin.cancellations.declined")}</Chip>
          ) : null}
        </span>
      ),
      seller: <SellerView c={c} />,
      actions:
        decision === "pending" && manage ? (
          <CancelRequestActions sellerOrderId={c.sellerOrderId} subOrderNo={c.subOrderNo} />
        ) : null,
    },
  }));

  return (
    <>
      <PageHeader
        {...routeHeader("cancellations")}
        meta={<HelpLink article="cancellations" topic={ta("admin.route.cancellations.title")} />}
      />
      <DataTable
        id="cancellations"
        caption={ta("admin.route.cancellations.title")}
        path="/orders/cancellations"
        params={params}
        views={false}
        tabs={
          <FilterTabs
            label={ta("admin.cancellations.tabs")}
            tabs={[
              {
                href: withParams("/orders/cancellations", {}, {}),
                label: ta("admin.cancellations.pending"),
                count: r.pending,
                urgent: true,
                current: decision === "pending",
              },
              {
                href: withParams("/orders/cancellations", {}, { tab: "decided" }),
                label: ta("admin.cancellations.decided"),
                current: decision === "decided",
              },
            ]}
          />
        }
        columns={[
          { key: "order", header: ta("admin.orders.col.order"), primary: true },
          { key: "customer", header: ta("admin.orders.col.customer") },
          { key: "reason", header: ta("admin.cancellations.col.reason"), width: "24%" },
          { key: "status", header: ta("admin.orders.col.status") },
          { key: "seller", header: ta("admin.cancellations.col.shopSide"), width: "22%" },
          ...(decision === "pending" && manage
            ? [
                {
                  key: "actions",
                  header: ta("admin.common.actions"),
                  card: "full" as const,
                  hideable: false,
                  srOnlyHeader: true,
                },
              ]
            : []),
        ]}
        rows={rows}
        pagination={{ page: r.page, pageSize: r.pageSize, total: r.total }}
        empty={{
          title:
            decision === "pending"
              ? ta("admin.cancellations.emptyPending")
              : ta("admin.cancellations.emptyDecided"),
          body: decision === "pending" ? ta("admin.cancellations.emptyPendingBody") : undefined,
          icon: <XCircle size={40} aria-hidden />,
        }}
      />
    </>
  );
}
