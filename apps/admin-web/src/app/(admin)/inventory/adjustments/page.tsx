import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { Sliders } from "@phosphor-icons/react/ssr";
import { ADJUSTMENT_KINDS } from "@toumun/contracts";
import { DataTable, tableParams } from "@/components/data-table";
import { HelpLink } from "@/components/help-link";
import { AdjustmentButton } from "@/components/inventory/adjustment-dialog";
import { InventoryNav } from "@/components/inventory/inventory-nav";
import { movementCells } from "@/components/inventory/movement-cells";
import { FilterTabs, PageHeader, withParams } from "@/components/ui";
import { pageOf, uuidOr } from "@/lib/inventory";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.inventory.adjust.title") };

const PATH = "/inventory/adjustments";

/** Adjustments list. `?new=1` opens "New adjustment"; with `&variant=<id>` that item is already chosen. */
export default async function AdjustmentsPage({
  searchParams,
}: PageProps<"/inventory/adjustments">) {
  await requirePermission("inventory.manage");
  const params = tableParams(await searchParams);
  const kind = ADJUSTMENT_KINDS.find((k) => k === params.kind);
  const page = pageOf(params.page);
  const variant = uuidOr(params.variant);
  const api = (await userApi()).admin.inventory;
  const [r, places, pre] = await Promise.all([
    api.adjustments({ kind, q: params.q, page, pageSize: 25 }),
    api.locations({}),
    variant ? api.variantOptions({ q: "", ids: [variant] }).catch(() => []) : Promise.resolve([]),
  ]);
  const button = (
    <AdjustmentButton
      key={variant ?? "none"}
      places={places}
      preset={pre[0]}
      openOnLoad={params.new === "1" || Boolean(pre[0])}
    />
  );

  return (
    <>
      <PageHeader
        title={ta("admin.inventory.adjust.title")}
        description={ta("admin.inventory.adjust.desc")}
        crumbs={[{ label: ta("admin.route.inventory.title"), href: "/inventory" }]}
        meta={<HelpLink article="stock-adjustments" topic={ta("admin.inventory.adjust.title")} />}
        actions={button}
      />
      <InventoryNav current="adjustments" />
      <DataTable
        id="inventory-adjustments"
        caption={ta("admin.inventory.adjust.caption")}
        path={PATH}
        params={params}
        tabs={
          <FilterTabs
            label={ta("admin.inventory.adjust.tabs")}
            tabs={[undefined, ...ADJUSTMENT_KINDS].map((k) => ({
              href: withParams(PATH, { q: params.q }, { kind: k }),
              label: ta(`admin.inventory.adjust.kind.${k ?? "all"}`),
              current: kind === k,
            }))}
          />
        }
        search={{ placeholder: ta("admin.inventory.adjust.search") }}
        columns={[
          { key: "product", header: ta("admin.inventory.move.col.product"), primary: true },
          { key: "what", header: ta("admin.inventory.move.col.what") },
          { key: "change", header: ta("admin.inventory.move.col.change"), numeric: true },
          { key: "place", header: ta("admin.inventory.move.col.place") },
          { key: "why", header: ta("admin.inventory.move.col.why"), card: "full" },
          { key: "by", header: ta("admin.inventory.move.col.by") },
          { key: "when", header: ta("admin.inventory.move.col.when") },
        ]}
        rows={r.items.map((m) => ({
          id: m.id,
          label: `${m.title}, ${m.variantLabel}`,
          cells: movementCells(m),
        }))}
        pagination={{ page, pageSize: 25, total: r.total }}
        empty={{
          icon: <Sliders size={40} aria-hidden />,
          title: ta("admin.inventory.adjust.empty"),
          body: ta("admin.inventory.adjust.emptyBody"),
        }}
      />
    </>
  );
}
