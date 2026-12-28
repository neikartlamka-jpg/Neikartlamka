import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUUpLeft, Receipt } from "@phosphor-icons/react/ssr";
import type { AdminOrderRow } from "@toumun/contracts";
import { ORDER_STATUSES, type OrderStatus } from "@toumun/domain";
import { buttonClass } from "@toumun/ui-web";
import { DataTable, tableParams, tableSort, type Row } from "@/components/data-table";
import { HelpLink } from "@/components/help-link";
import { DeadlineClock } from "@/components/order-flow";
import { Chip, FilterTabs, OrderChip, PageHeader, PaymentChip, withParams } from "@/components/ui";
import { dateShort, money, phone, time } from "@/lib/format";
import { can, routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.route.orders.title") };

const TABS: { label: string; status?: OrderStatus }[] = [
  { label: ta("admin.orders.quick.all") },
  { label: ta("admin.orders.quick.confirmed"), status: "confirmed" },
  { label: ta("admin.orders.quick.accepted"), status: "accepted" },
  { label: ta("admin.orders.quick.packed"), status: "packed" },
  { label: ta("admin.orders.quick.outForDelivery"), status: "out_for_delivery" },
  { label: ta("admin.orders.quick.deliveryFailed"), status: "delivery_failed" },
  { label: ta("admin.orders.quick.delivered"), status: "delivered" },
  { label: ta("admin.orders.quick.cancelled"), status: "cancelled" },
];

const PIN = /^[1-9]\d{5}$/;

const isClosed = (shops: readonly { status: string }[]) =>
  shops.length > 0 && shops.every((s) => s.status === "cancelled" || s.status === "rejected");

/** Late / due-soon, cancel requests, returns and disputes: what needs a look, as small chips. */
function Flags({ o }: { o: AdminOrderRow }) {
  const chips = [
    o.sla === "late" ? (
      <Chip key="late" tone="danger">
        {ta("admin.orders.list.late")}
      </Chip>
    ) : o.sla === "due" ? (
      <Chip key="due" tone="warning">
        {ta("admin.orders.list.dueSoon")}
      </Chip>
    ) : null,
    o.pendingCancelRequests ? (
      <Chip key="cr" tone="warning">
        {ta("admin.orders.flag.cancelRequested")}
      </Chip>
    ) : null,
    o.hasReturn ? (
      <Chip key="ret" tone="info">
        {ta("admin.orders.list.return")}
      </Chip>
    ) : null,
    o.hasDispute ? (
      <Chip key="dis" tone="danger">
        {ta("admin.orders.list.dispute")}
      </Chip>
    ) : null,
  ].filter(Boolean);
  if (!chips.length && !o.promisedBy) return null;
  return (
    <span className="mt-1 flex flex-wrap gap-1">
      {chips}
      {o.promisedBy && o.sla !== "late" ? (
        <DeadlineClock label={ta("admin.orders.flag.hourDue")} at={o.promisedBy} />
      ) : null}
    </span>
  );
}

export default async function OrdersPage({ searchParams }: PageProps<"/orders">) {
  const staff = await requirePermission("orders.view");
  const params = tableParams(await searchParams);
  const status = ORDER_STATUSES.find((s) => s === params.status);
  const payment =
    params.payment === "cod" || params.payment === "online" ? params.payment : undefined;
  const sla = params.sla === "late" || params.sla === "due" ? params.sla : undefined;
  const page = Math.min(1000, Math.max(1, Number(params.page) || 1));
  const { sort, dir } = tableSort(params, ["placed", "total"]);
  // A 6-digit search is a PIN code; anything else searches order number, name and phone.
  const rawQ = params.q?.trim().slice(0, 80);
  const pinQ = rawQ && PIN.test(rawQ) ? rawQ : undefined;
  const r = await (
    await userApi()
  ).admin.orders({
    q: pinQ ? undefined : rawQ || undefined,
    pincode: pinQ ?? (params.pincode && PIN.test(params.pincode) ? params.pincode : undefined),
    status,
    payment,
    storeId: params.storeId && /^[0-9a-f-]{36}$/i.test(params.storeId) ? params.storeId : undefined,
    locality: params.locality?.slice(0, 80) || undefined,
    from: params.from && /^\d{4}-\d{2}-\d{2}$/.test(params.from) ? params.from : undefined,
    to: params.to && /^\d{4}-\d{2}-\d{2}$/.test(params.to) ? params.to : undefined,
    cancelRequests: params.cancel === "1" ? true : undefined,
    hasReturn: params.returns === "1" ? true : undefined,
    hasDispute: params.disputes === "1" ? true : undefined,
    sla,
    sort: sort as "placed" | "total" | undefined,
    dir: sort ? dir : undefined,
    page,
    pageSize: 25,
  });
  const tabBase = { ...params, status: undefined, cancel: undefined, page: undefined };

  const rows: Row[] = r.items.map((o) => ({
    id: o.id,
    href: `/orders/${o.id}`,
    label: o.orderNo,
    tone:
      o.sla === "late" || o.hasDispute
        ? "danger"
        : o.sla === "due" || o.pendingCancelRequests
          ? "warning"
          : undefined,
    cells: {
      order: (
        <span className="block min-w-0">
          <Link
            href={`/orders/${o.id}`}
            className="num font-medium text-ink hover:text-navy hover:underline"
          >
            {o.orderNo}
          </Link>
          <span className="block text-caption text-ink-3">
            {ta("admin.orders.itemCount", { count: o.itemCount })}
            <span className="md:hidden">
              {" · "}
              {dateShort(o.placedAt)}, {time(o.placedAt)}
            </span>
          </span>
          <Flags o={o} />
        </span>
      ),
      placed: (
        <span className="whitespace-nowrap text-ink-2">
          {dateShort(o.placedAt)}
          <span className="block text-caption text-ink-3">{time(o.placedAt)}</span>
        </span>
      ),
      customer: (
        <span className="block min-w-0">
          <span className="block truncate">
            {o.customerName || ta("admin.orders.customer.noName")}
          </span>
          <span className="num block truncate text-caption text-ink-3">
            {[o.customerPhone ? phone(o.customerPhone) : null, o.locality, o.pincode]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
      ),
      shops: (
        <ul className="flex min-w-0 flex-col gap-1">
          {o.shops.map((s, i) => (
            <li key={i} className="flex min-w-0 items-center gap-2">
              <OrderChip status={s.status} />
              <span className="max-w-44 truncate text-caption text-ink-2">{s.name}</span>
            </li>
          ))}
        </ul>
      ),
      payment: (
        <span className="block">
          <PaymentChip status={o.paymentStatus} closed={isClosed(o.shops)} />
          <span className="mt-0.5 block text-caption text-ink-3">
            {o.paymentMethod === "cod" ? ta("admin.orders.pay.cod") : ta("admin.orders.pay.online")}
          </span>
        </span>
      ),
      total: <span className="num font-medium">{money(o.totalPaise)}</span>,
    },
  }));

  return (
    <>
      <PageHeader
        {...routeHeader("orders")}
        meta={<HelpLink article="orders" topic={ta("admin.route.orders.title")} />}
        actions={
          can(staff, "refunds.create") ? (
            <Link href="/refunds/new" className={buttonClass({ variant: "secondary" })}>
              <ArrowUUpLeft size={18} aria-hidden />
              {ta("admin.quick.refundOrder")}
            </Link>
          ) : null
        }
      />
      <DataTable
        id="orders"
        caption={ta("admin.route.orders.title")}
        path="/orders"
        params={params}
        tabs={
          <FilterTabs
            label={ta("admin.orders.quickFilters")}
            tabs={[
              ...TABS.map((t) => ({
                href: withParams("/orders", tabBase, { status: t.status }),
                label: t.label,
                current: t.status === status && params.cancel !== "1",
              })),
              {
                href: withParams("/orders", tabBase, { cancel: "1" }),
                label: ta("admin.orders.quick.cancelRequests"),
                current: params.cancel === "1",
              },
            ]}
          />
        }
        search={{ placeholder: ta("admin.orders.list.search") }}
        filters={[
          {
            type: "select",
            key: "storeId",
            label: ta("admin.orders.list.shop"),
            options: r.stores.map((s) => ({ value: s.id, label: s.name })),
          },
          {
            type: "select",
            key: "payment",
            label: ta("admin.orders.col.payment"),
            options: [
              { value: "online", label: ta("admin.orders.pay.online") },
              { value: "cod", label: ta("admin.orders.list.codOnly") },
            ],
          },
          {
            type: "select",
            key: "sla",
            label: ta("admin.orders.list.deadline"),
            options: [
              { value: "late", label: ta("admin.orders.list.late") },
              { value: "due", label: ta("admin.orders.list.dueSoon") },
            ],
          },
          {
            type: "select",
            key: "locality",
            label: ta("admin.orders.list.area"),
            options: r.localities.map((l) => ({ value: l, label: l })),
          },
          {
            type: "date-range",
            key: "date",
            label: ta("admin.orders.list.placed"),
            fromKey: "from",
            toKey: "to",
          },
          { type: "toggle", key: "returns", label: ta("admin.orders.list.hasReturn") },
          { type: "toggle", key: "disputes", label: ta("admin.orders.list.hasDispute") },
        ]}
        columns={[
          { key: "order", header: ta("admin.orders.col.order"), primary: true },
          { key: "placed", header: ta("admin.orders.col.placed"), sortable: true, card: "hide" },
          { key: "customer", header: ta("admin.orders.col.customer"), width: "22%" },
          { key: "shops", header: ta("admin.orders.col.shopsStatus") },
          { key: "payment", header: ta("admin.orders.col.payment") },
          { key: "total", header: ta("admin.orders.col.total"), numeric: true, sortable: true },
        ]}
        rows={rows}
        pagination={{ page: r.page, pageSize: r.pageSize, total: r.total }}
        exportKind="orders"
        empty={{
          title: ta("admin.overview.latestEmpty"),
          body: ta("admin.overview.latestEmptyBody"),
          icon: <Receipt size={40} aria-hidden />,
        }}
        emptyFiltered={{
          title: ta("admin.orders.emptyFiltered"),
          body: ta("admin.common.changeFilters"),
        }}
      />
    </>
  );
}
