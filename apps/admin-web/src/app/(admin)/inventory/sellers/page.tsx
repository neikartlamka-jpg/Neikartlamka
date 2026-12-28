import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { Storefront } from "@phosphor-icons/react/ssr";
import { DataTable, tableParams } from "@/components/data-table";
import { FieldHint } from "@/components/field-hint";
import { HelpLink } from "@/components/help-link";
import { InventoryNav } from "@/components/inventory/inventory-nav";
import { Chip, FilterTabs, PageHeader, Thumb, withParams } from "@/components/ui";
import { ago } from "@/lib/format";
import { pageOf, uuidOr } from "@/lib/inventory";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.inventory.sellers.title") };

const PATH = "/inventory/sellers";
const FILTERS = ["all", "low", "out"] as const;

export default async function SellersStockPage({ searchParams }: PageProps<"/inventory/sellers">) {
  await requirePermission("inventory.manage");
  const params = tableParams(await searchParams);
  const filter = FILTERS.find((f) => f === params.filter) ?? "all";
  const page = pageOf(params.page);
  const r = await (
    await userApi()
  ).admin.inventory.sellerStock({
    q: params.q,
    filter,
    storeId: uuidOr(params.storeId),
    page,
    pageSize: 25,
  });

  return (
    <>
      <PageHeader
        title={ta("admin.inventory.sellers.title")}
        description={ta("admin.inventory.sellers.desc")}
        crumbs={[{ label: ta("admin.route.inventory.title"), href: "/inventory" }]}
        meta={<HelpLink article="inventory" topic={ta("admin.inventory.sellers.title")} />}
      />
      <InventoryNav current="sellers" />
      <FieldHint className="mb-4 rounded-md border border-line bg-surface p-4">
        {ta("admin.inventory.sellers.viewOnly")}
      </FieldHint>
      <DataTable
        id="inventory-seller-stock"
        caption={ta("admin.inventory.sellers.caption")}
        path={PATH}
        params={params}
        tabs={
          <FilterTabs
            label={ta("admin.inventory.stock.tabs")}
            tabs={FILTERS.map((f) => ({
              href: withParams(
                PATH,
                { q: params.q, storeId: params.storeId },
                { filter: f === "all" ? undefined : f },
              ),
              label: ta(`admin.inventory.stock.tab.${f}`),
              current: filter === f,
            }))}
          />
        }
        search={{ placeholder: ta("admin.inventory.sellers.search") }}
        filters={
          r.stores.length
            ? [
                {
                  type: "select",
                  key: "storeId",
                  label: ta("admin.inventory.sellers.shop"),
                  options: r.stores.map((s) => ({ value: s.id, label: s.name })),
                },
              ]
            : []
        }
        columns={[
          { key: "product", header: ta("admin.inventory.stock.col.product"), primary: true },
          { key: "shop", header: ta("admin.inventory.sellers.col.shop") },
          { key: "onHand", header: ta("admin.inventory.stock.col.onHand"), numeric: true },
          { key: "held", header: ta("admin.inventory.stock.col.held"), numeric: true },
          { key: "available", header: ta("admin.inventory.stock.col.available"), numeric: true },
          { key: "updated", header: ta("admin.inventory.sellers.col.updated") },
        ]}
        rows={r.items.map((s) => ({
          id: s.variantId,
          label: `${s.title}, ${s.variantLabel}`,
          tone: s.stock === "out" ? "danger" : s.stock === "low" ? "warning" : undefined,
          cells: {
            product: (
              <div className="flex min-w-0 items-center gap-3">
                <Thumb imageKey={s.imageKey} />
                <div className="min-w-0">
                  <Link
                    href={`/products/${s.productId}`}
                    className="line-clamp-1 font-medium text-ink hover:text-navy hover:underline"
                  >
                    {s.title}
                  </Link>
                  <p className="truncate text-caption text-ink-3">
                    {s.variantLabel} · {s.sku}
                  </p>
                </div>
              </div>
            ),
            shop: (
              <Link href={`/sellers/${s.sellerId}`} className="hover:text-navy hover:underline">
                {s.storeName}
              </Link>
            ),
            onHand: <span className="num">{s.onHand}</span>,
            held: <span className="num text-ink-2">{s.held}</span>,
            available: (
              <span className="inline-flex items-center justify-end gap-2">
                {s.stock !== "ok" ? (
                  <Chip tone={s.stock === "out" ? "danger" : "warning"}>
                    {s.stock === "out"
                      ? ta("admin.inventory.stock.out")
                      : ta("admin.inventory.stock.low")}
                  </Chip>
                ) : null}
                <span className="num font-semibold">{s.available}</span>
              </span>
            ),
            updated: <span className="text-ink-2">{ago(s.updatedAt)}</span>,
          },
        }))}
        pagination={{ page, pageSize: 25, total: r.total }}
        empty={{
          icon: <Storefront size={40} aria-hidden />,
          title: ta("admin.inventory.sellers.empty"),
          body: ta("admin.inventory.sellers.emptyBody"),
        }}
      />
    </>
  );
}
