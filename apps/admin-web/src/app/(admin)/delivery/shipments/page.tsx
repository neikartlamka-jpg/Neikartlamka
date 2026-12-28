import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { ArrowSquareOut, Package } from "@phosphor-icons/react/ssr";
import { SHIPMENT_CARRIERS, type ShipmentRow } from "@toumun/contracts";
import { statusTone } from "@toumun/domain";
import { DataTable, tableParams, type Row } from "@/components/data-table";
import { Couriers } from "@/components/delivery/couriers";
import { FixedExport } from "@/components/delivery/period-export";
import { Chip, PageHeader, Panel } from "@/components/ui";
import { ago, dateTime } from "@/lib/format";
import { routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.route.shipments.title") };

const CARRIER: Record<ShipmentRow["carrier"], Parameters<typeof ta>[0]> = {
  platform_rider: "admin.delivery.shipments.carrier.rider",
  seller: "admin.delivery.shipments.carrier.seller",
  courier: "admin.delivery.shipments.carrier.courier",
};

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Shipments & couriers (phase2plan.md 4.11): every delivery and return pickup with who carries it and its tracking. */
export default async function ShipmentsPage({ searchParams }: PageProps<"/delivery/shipments">) {
  await requirePermission("delivery.manage");
  const params = tableParams(await searchParams);
  const page = Math.min(1000, Math.max(1, Number(params.page) || 1));
  const carrier = SHIPMENT_CARRIERS.find((c) => c === params.carrier);
  const kind = params.kind === "forward" || params.kind === "return" ? params.kind : undefined;
  const api = await userApi();
  const [r, couriers] = await Promise.all([
    api.admin.delivery.shipments({
      q: params.q?.slice(0, 80) || undefined,
      carrier,
      courierId:
        params.courier && /^[0-9a-f-]{36}$/i.test(params.courier) ? params.courier : undefined,
      kind,
      open: params.open === "1" ? true : undefined,
      page,
      pageSize: 25,
    }),
    api.admin.delivery.couriers({}),
  ]);
  const now = new Date();
  const exportParams = { from: isoDay(new Date(now.getTime() - 30 * 86_400_000)), to: isoDay(now) };

  const rows: Row[] = r.items.map((s) => ({
    id: s.id,
    href: `/orders/${s.orderId}`,
    label: s.subOrderNo,
    cells: {
      order: (
        <span className="min-w-0">
          <span className="num block font-medium text-ink">{s.subOrderNo}</span>
          <span className="block truncate text-caption text-ink-3">{s.storeName}</span>
        </span>
      ),
      kind:
        s.kind === "return" ? (
          <Chip tone="info">{ta("admin.delivery.shipments.kind.return")}</Chip>
        ) : (
          <span className="text-ink-2">{ta("admin.delivery.shipments.kind.forward")}</span>
        ),
      carrier: (
        <span className="min-w-0">
          <span className="block">{s.courierName ?? ta(CARRIER[s.carrier])}</span>
          {s.riderName ? (
            <span className="block truncate text-caption text-ink-3">{s.riderName}</span>
          ) : null}
        </span>
      ),
      tracking: s.trackingNo ? (
        s.trackingUrl ? (
          <a
            href={s.trackingUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="num inline-flex min-h-9 items-center gap-1 text-navy hover:underline"
          >
            {s.trackingNo} <ArrowSquareOut size={12} aria-hidden />
            <span className="sr-only">{ta("admin.common.opensInNewTab")}</span>
          </a>
        ) : (
          <span className="num">{s.trackingNo}</span>
        )
      ) : (
        <span className="text-ink-3">—</span>
      ),
      status: (
        <span className="flex flex-wrap items-center gap-1.5">
          <Chip tone={statusTone(s.status)}>{s.statusLabel}</Chip>
          {s.attempts > 1 ? (
            <span className="text-caption text-warning">
              {ta("admin.delivery.shipments.attempts", { count: s.attempts })}
            </span>
          ) : null}
        </span>
      ),
      created: <span title={dateTime(s.createdAt)}>{ago(s.createdAt)}</span>,
      delivered: s.deliveredAt
        ? dateTime(s.deliveredAt)
        : s.pickedAt
          ? ta("admin.delivery.shipments.pickedAt", { when: ago(s.pickedAt) })
          : "—",
    },
  }));

  return (
    <>
      <PageHeader
        {...routeHeader("shipments")}
        crumbs={[{ label: ta("admin.route.delivery.title"), href: "/delivery" }]}
      />
      <div className="flex flex-col gap-5">
        <div className="rounded-md border border-line bg-surface">
          <DataTable
            id="shipments"
            caption={ta("admin.route.shipments.title")}
            path="/delivery/shipments"
            params={params}
            search={{ placeholder: ta("admin.delivery.shipments.search") }}
            filters={[
              {
                type: "select",
                key: "carrier",
                label: ta("admin.delivery.shipments.col.carrier"),
                options: SHIPMENT_CARRIERS.map((c) => ({ value: c, label: ta(CARRIER[c]) })),
              },
              {
                type: "select",
                key: "courier",
                label: ta("admin.delivery.shipments.courier"),
                options: r.couriers.map((c) => ({ value: c.id, label: c.name })),
              },
              {
                type: "select",
                key: "kind",
                label: ta("admin.delivery.shipments.col.kind"),
                options: [
                  { value: "forward", label: ta("admin.delivery.shipments.kind.forward") },
                  { value: "return", label: ta("admin.delivery.shipments.kind.return") },
                ],
              },
              {
                type: "toggle",
                key: "open",
                label: ta("admin.delivery.shipments.openOnly"),
                value: "1",
              },
            ]}
            columns={[
              { key: "order", header: ta("admin.delivery.shipments.col.order"), primary: true },
              { key: "kind", header: ta("admin.delivery.shipments.col.kind") },
              { key: "carrier", header: ta("admin.delivery.shipments.col.carrier") },
              { key: "tracking", header: ta("admin.delivery.shipments.col.tracking") },
              { key: "status", header: ta("admin.delivery.shipments.col.status") },
              { key: "created", header: ta("admin.delivery.shipments.col.created"), numeric: true },
              {
                key: "delivered",
                header: ta("admin.delivery.shipments.col.delivered"),
                numeric: true,
                hidden: true,
              },
            ]}
            rows={rows}
            pagination={{ page: r.page, pageSize: r.pageSize, total: r.total }}
            toolbar={<FixedExport kind="shipments" params={exportParams} />}
            empty={{
              icon: <Package size={40} aria-hidden />,
              title: ta("admin.delivery.shipments.empty"),
              body: ta("admin.delivery.shipments.emptyBody"),
            }}
          />
        </div>
        <Panel id="couriers" title={ta("admin.delivery.couriers.title")} bodyClassName="p-0">
          <p className="border-b border-line px-4 py-3 text-body-sm text-ink-2">
            {ta("admin.delivery.couriers.intro")}
          </p>
          <Couriers couriers={couriers} />
        </Panel>
      </div>
    </>
  );
}
