import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import {
  DATA_REQUEST_KINDS,
  DATA_REQUEST_STATUSES,
  type DataRequestStatus,
} from "@toumun/contracts";
import { DataTable, tableParams, type Row } from "@/components/data-table";
import { DrStatusChip, DueChip } from "@/components/data-request-view";
import Link from "next/link";
import { HelpLink } from "@/components/help-link";
import { Chip, FilterTabs, PageHeader, withParams } from "@/components/ui";
import { date } from "@/lib/format";
import { routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.route.dataRequests.title") };

const TABS = ["open", "in_progress", "completed", "rejected", "all"] as const;

export default async function DataRequestsPage({
  searchParams,
}: PageProps<"/customers/data-requests">) {
  await requirePermission("customers.manage");
  const params = tableParams(await searchParams);
  const tab = TABS.find((t) => t === params.status) ?? "open";
  const kind = DATA_REQUEST_KINDS.find((k) => k === params.kind);
  const r = await (
    await userApi()
  ).admin.dataRequests.list({
    status: tab === "all" ? undefined : (tab as DataRequestStatus),
    kind,
    q: params.q?.slice(0, 80) || undefined,
  });
  const total = DATA_REQUEST_STATUSES.reduce((a, s) => a + r.counts[s], 0);
  const tabBase = { ...params, status: undefined, page: undefined };

  const rows: Row[] = r.items.map((d) => ({
    id: d.id,
    href: `/customers/data-requests/${d.id}`,
    label: `${ta(`admin.dr.kind.${d.kind}`)} · ${d.customer?.name ?? ""}`,
    tone: d.overdue ? "danger" : undefined,
    cells: {
      request: (
        <span className="block min-w-0">
          <Link
            href={`/customers/data-requests/${d.id}`}
            className="block font-medium text-ink hover:text-navy hover:underline"
          >
            {ta(`admin.dr.kind.${d.kind}`)}
          </Link>
          <span className="block truncate text-caption text-ink-3">{d.details ?? "—"}</span>
        </span>
      ),
      customer: d.customer ? (
        <span className="block min-w-0">
          <span className="block truncate">{d.customer.name}</span>
          <span className="num block text-caption text-ink-3">{d.customer.phoneMasked ?? "—"}</span>
        </span>
      ) : (
        "—"
      ),
      source: ta(
        `admin.dr.source.${(["app", "email", "phone", "grievance", "staff"].includes(d.source) ? d.source : "staff") as "app"}`,
      ),
      received: date(d.createdAt),
      due:
        d.status === "open" || d.status === "in_progress" ? (
          <DueChip dueAt={d.dueAt} />
        ) : (
          <span className="text-ink-3">{d.completedAt ? date(d.completedAt) : "—"}</span>
        ),
      status: (
        <span className="flex flex-wrap gap-1">
          <DrStatusChip status={d.status} />
          {d.customer?.erased ? <Chip tone="neutral">{ta("admin.cust.erased")}</Chip> : null}
        </span>
      ),
      handler: d.handledBy ?? <span className="text-ink-3">{ta("admin.dr.nobodyYet")}</span>,
    },
  }));

  return (
    <>
      <PageHeader
        {...routeHeader("dataRequests")}
        meta={
          <>
            {r.overdue ? (
              <Chip tone="danger">{ta("admin.dr.overdueCount", { count: r.overdue })}</Chip>
            ) : null}
            <HelpLink article="privacy-requests" topic={ta("admin.route.dataRequests.title")} />
          </>
        }
      />
      <p className="max-w-3xl mb-4 text-body-sm text-ink-2">{ta("admin.dr.intro")}</p>
      <DataTable
        id="data-requests"
        caption={ta("admin.route.dataRequests.title")}
        path="/customers/data-requests"
        params={params}
        views={false}
        tabs={
          <FilterTabs
            label={ta("admin.dr.tabs")}
            tabs={TABS.map((t) => ({
              href: withParams("/customers/data-requests", tabBase, {
                status: t === "open" ? undefined : t,
              }),
              label: t === "all" ? ta("admin.orders.quick.all") : ta(`admin.dr.status.${t}`),
              count: t === "all" ? total : r.counts[t],
              current: tab === t,
              urgent: t === "open",
            }))}
          />
        }
        search={{ placeholder: ta("admin.dr.search") }}
        filters={[
          {
            type: "select",
            key: "kind",
            label: ta("admin.cust.dr.kind"),
            options: DATA_REQUEST_KINDS.map((k) => ({ value: k, label: ta(`admin.dr.kind.${k}`) })),
          },
        ]}
        columns={[
          { key: "request", header: ta("admin.dr.col.request"), primary: true, width: "30%" },
          { key: "customer", header: ta("admin.orders.col.customer") },
          { key: "source", header: ta("admin.cust.dr.source"), hidden: true },
          { key: "received", header: ta("admin.dr.col.received") },
          { key: "due", header: ta("admin.dr.col.due") },
          { key: "status", header: ta("admin.orders.col.status") },
          { key: "handler", header: ta("admin.dr.col.handler"), hidden: true },
        ]}
        rows={rows}
        empty={{
          title: tab === "open" ? ta("admin.dr.emptyOpen") : ta("admin.dr.empty"),
          body: ta("admin.dr.emptyBody"),
        }}
      />
    </>
  );
}
