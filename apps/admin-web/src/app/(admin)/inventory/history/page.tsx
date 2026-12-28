import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { ClockCounterClockwise } from "@phosphor-icons/react/ssr";
import { MOVEMENT_REASONS } from "@toumun/contracts";
import { DataTable, tableParams } from "@/components/data-table";
import { HelpLink } from "@/components/help-link";
import { InventoryNav } from "@/components/inventory/inventory-nav";
import { movementCells } from "@/components/inventory/movement-cells";
import { PageHeader } from "@/components/ui";
import { isoDateOr, pageOf, reasonLabel, uuidOr } from "@/lib/inventory";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.inventory.history.title") };

const PATH = "/inventory/history";

export default async function StockHistoryPage({ searchParams }: PageProps<"/inventory/history">) {
  await requirePermission("inventory.manage");
  const params = tableParams(await searchParams);
  const reason = MOVEMENT_REASONS.find((x) => x === params.reason);
  const page = pageOf(params.page);
  const api = (await userApi()).admin.inventory;
  const [r, places] = await Promise.all([
    api.history({
      q: params.q,
      variantId: uuidOr(params.variantId),
      locationId: uuidOr(params.locationId),
      reason,
      from: isoDateOr(params.from),
      to: isoDateOr(params.to),
      page,
      pageSize: 50,
    }),
    api.locations({}),
  ]);

  return (
    <>
      <PageHeader
        title={ta("admin.inventory.history.title")}
        description={ta("admin.inventory.history.desc")}
        crumbs={[{ label: ta("admin.route.inventory.title"), href: "/inventory" }]}
        meta={<HelpLink article="stock-history" topic={ta("admin.inventory.history.title")} />}
      />
      <InventoryNav current="history" />
      <DataTable
        id="inventory-history"
        caption={ta("admin.inventory.history.caption")}
        path={PATH}
        params={params}
        search={{ placeholder: ta("admin.inventory.history.search") }}
        filters={[
          {
            type: "select",
            key: "reason",
            label: ta("admin.inventory.history.filterReason"),
            options: MOVEMENT_REASONS.map((x) => ({ value: x, label: reasonLabel(x) })),
          },
          ...(places.length > 1
            ? [
                {
                  type: "select" as const,
                  key: "locationId",
                  label: ta("admin.inventory.history.filterPlace"),
                  options: places.map((p) => ({ value: p.id, label: p.name })),
                },
              ]
            : []),
          {
            type: "date-range",
            key: "dates",
            label: ta("admin.inventory.history.filterDate"),
            fromKey: "from",
            toKey: "to",
          },
        ]}
        columns={[
          { key: "when", header: ta("admin.inventory.move.col.when") },
          { key: "product", header: ta("admin.inventory.move.col.product"), primary: true },
          { key: "what", header: ta("admin.inventory.move.col.what") },
          { key: "change", header: ta("admin.inventory.move.col.change"), numeric: true },
          { key: "place", header: ta("admin.inventory.move.col.place") },
          { key: "supplier", header: ta("admin.inventory.move.col.supplier"), hidden: true },
          {
            key: "unitCost",
            header: ta("admin.inventory.move.col.unitCost"),
            numeric: true,
            hidden: true,
          },
          { key: "ref", header: ta("admin.inventory.move.col.ref") },
          { key: "why", header: ta("admin.inventory.move.col.why"), card: "full" },
          { key: "by", header: ta("admin.inventory.move.col.by") },
        ]}
        rows={r.items.map((m) => ({
          id: m.id,
          label: `${m.title}, ${m.variantLabel}`,
          cells: movementCells(m),
        }))}
        pagination={{ page, pageSize: 50, total: r.total }}
        exportKind="inventory_movements"
        empty={{
          icon: <ClockCounterClockwise size={40} aria-hidden />,
          title: ta("admin.inventory.history.empty"),
          body: ta("admin.inventory.history.emptyBody"),
        }}
      />
    </>
  );
}
