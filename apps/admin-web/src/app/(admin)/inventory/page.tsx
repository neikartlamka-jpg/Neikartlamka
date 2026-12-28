import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDown, Package, Sliders } from "@phosphor-icons/react/ssr";
import { STOCK_FILTERS } from "@toumun/contracts";
import { buttonClass } from "@toumun/ui-web";
import { DataTable, tableParams, tableSort } from "@/components/data-table";
import { HelpLink } from "@/components/help-link";
import { InventoryNav } from "@/components/inventory/inventory-nav";
import { KpiRow, KpiTile } from "@/components/kpi";
import { Chip, FilterTabs, PageHeader, Thumb, withParams } from "@/components/ui";
import { money, moneyShort } from "@/lib/format";
import { pageOf, uuidOr } from "@/lib/inventory";
import { routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.route.inventory.title") };

const PATH = "/inventory";
const TAB: Record<(typeof STOCK_FILTERS)[number], string> = {
  all: ta("admin.inventory.stock.tab.all"),
  in: ta("admin.inventory.stock.tab.in"),
  low: ta("admin.inventory.stock.tab.low"),
  out: ta("admin.inventory.stock.tab.out"),
};
const SORTS = ["title", "available", "value"] as const;

export default async function InventoryStockPage({ searchParams }: PageProps<"/inventory">) {
  await requirePermission("inventory.manage");
  const params = tableParams(await searchParams);
  const filter = STOCK_FILTERS.find((f) => f === params.filter) ?? "all";
  const page = pageOf(params.page);
  const t0 = tableSort(params, SORTS);
  const sort = SORTS.find((s) => s === t0.sort);
  const dir = t0.dir;
  const api = (await userApi()).admin.inventory;
  const [r, places] = await Promise.all([
    api.stock({
      q: params.q,
      filter,
      locationId: uuidOr(params.locationId),
      sort: sort ?? "title",
      dir: sort ? dir : "asc",
      page,
      pageSize: 25,
    }),
    api.locations({}),
  ]);
  const t = r.totals;
  const placeName = new Map(places.map((p) => [p.id, p.name]));

  return (
    <>
      <PageHeader
        {...routeHeader("inventory")}
        meta={<HelpLink article="inventory" topic={ta("admin.inventory.help")} />}
        actions={
          <Link href="/inventory/stock-in/new" className={buttonClass({ variant: "primary" })}>
            <ArrowDown size={18} aria-hidden />
            {ta("admin.inventory.stock.receive")}
          </Link>
        }
      />
      <InventoryNav current="stock" />
      <KpiRow className="mb-5 md:grid-cols-3 2xl:grid-cols-6">
        <KpiTile
          label={ta("admin.inventory.stock.kpi.items")}
          value={t.skus.toLocaleString("en-IN")}
          hint={ta("admin.inventory.stock.kpi.itemsHint")}
        />
        <KpiTile
          label={ta("admin.inventory.stock.kpi.units")}
          value={t.units.toLocaleString("en-IN")}
        />
        <KpiTile
          label={ta("admin.inventory.stock.kpi.held")}
          value={t.held.toLocaleString("en-IN")}
          hint={ta("admin.inventory.stock.kpi.heldHint")}
        />
        <KpiTile
          label={ta("admin.inventory.stock.kpi.value")}
          value={moneyShort(t.valueAtCostPaise)}
          hint={
            t.uncosted
              ? ta("admin.inventory.stock.kpi.uncosted", { count: t.uncosted })
              : ta("admin.inventory.stock.kpi.allCosted")
          }
        />
        <KpiTile
          label={ta("admin.inventory.stock.kpi.low")}
          value={t.low.toLocaleString("en-IN")}
          hint={ta("admin.inventory.stock.kpi.lowHint")}
          tone={t.low ? "warning" : "neutral"}
          href={withParams(PATH, {}, { filter: "low" })}
        />
        <KpiTile
          label={ta("admin.inventory.stock.kpi.out")}
          value={t.out.toLocaleString("en-IN")}
          hint={ta("admin.inventory.stock.kpi.outHint")}
          tone={t.out ? "danger" : "neutral"}
          href={withParams(PATH, {}, { filter: "out" })}
        />
      </KpiRow>
      <DataTable
        id="inventory-stock"
        caption={ta("admin.inventory.stock.caption")}
        path={PATH}
        params={params}
        tabs={
          <FilterTabs
            label={ta("admin.inventory.stock.tabs")}
            tabs={STOCK_FILTERS.map((f) => ({
              href: withParams(
                PATH,
                { q: params.q, locationId: params.locationId },
                { filter: f === "all" ? undefined : f },
              ),
              label: TAB[f],
              count: r.counts[f],
              current: filter === f,
              urgent: f === "out",
            }))}
          />
        }
        search={{ placeholder: ta("admin.inventory.stock.search") }}
        filters={
          places.length > 1
            ? [
                {
                  type: "select",
                  key: "locationId",
                  label: ta("admin.inventory.stock.filterPlace"),
                  options: places.map((p) => ({ value: p.id, label: p.name })),
                },
              ]
            : []
        }
        columns={[
          {
            key: "title",
            header: ta("admin.inventory.stock.col.product"),
            primary: true,
            sortable: true,
          },
          { key: "onHand", header: ta("admin.inventory.stock.col.onHand"), numeric: true },
          { key: "held", header: ta("admin.inventory.stock.col.held"), numeric: true },
          {
            key: "available",
            header: ta("admin.inventory.stock.col.available"),
            numeric: true,
            sortable: true,
          },
          {
            key: "lowAt",
            header: ta("admin.inventory.stock.col.lowAt"),
            numeric: true,
            hidden: true,
          },
          { key: "places", header: ta("admin.inventory.stock.col.places") },
          { key: "cost", header: ta("admin.inventory.stock.col.cost"), numeric: true },
          {
            key: "value",
            header: ta("admin.inventory.stock.col.value"),
            numeric: true,
            sortable: true,
          },
          {
            key: "actions",
            header: ta("admin.inventory.stock.col.actions"),
            card: "full",
            hideable: false,
            srOnlyHeader: true,
          },
        ]}
        rows={r.items.map((s) => ({
          id: s.variantId,
          label: `${s.title}, ${s.variantLabel}`,
          tone: s.stock === "out" ? "danger" : s.stock === "low" ? "warning" : undefined,
          cells: {
            title: (
              <div className="flex min-w-0 items-center gap-3">
                <Thumb imageKey={s.imageKey} />
                <div className="min-w-0">
                  <Link
                    href={`/own-store/products/${s.productId}`}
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
            onHand: <span className="num">{s.onHand.toLocaleString("en-IN")}</span>,
            held: <span className="num text-ink-2">{s.held.toLocaleString("en-IN")}</span>,
            available: (
              <span className="inline-flex items-center justify-end gap-2">
                {s.stock !== "ok" ? (
                  <Chip tone={s.stock === "out" ? "danger" : "warning"} className="h-5 px-2">
                    {s.stock === "out"
                      ? ta("admin.inventory.stock.out")
                      : ta("admin.inventory.stock.low")}
                  </Chip>
                ) : null}
                <span className="num font-semibold">{s.available.toLocaleString("en-IN")}</span>
              </span>
            ),
            lowAt: <span className="num">{s.lowStockAt}</span>,
            places: s.byLocation.length ? (
              <span className="flex flex-wrap gap-1">
                {s.byLocation.map((l) => (
                  <span
                    key={l.locationId}
                    className="inline-flex h-6 items-center gap-1 rounded-full bg-sunken px-2 text-caption whitespace-nowrap text-ink-2"
                  >
                    {placeName.get(l.locationId) ?? l.name}
                    <span className="num font-semibold text-ink">{l.onHand}</span>
                  </span>
                ))}
              </span>
            ) : (
              <span className="text-caption text-ink-3">{ta("admin.inventory.stock.nowhere")}</span>
            ),
            cost:
              s.costPaise === null ? (
                <span className="text-caption whitespace-nowrap text-ink-3">
                  {ta("admin.inventory.common.costUnknown")}
                </span>
              ) : (
                <span className="num">{money(s.costPaise)}</span>
              ),
            value:
              s.valueAtCostPaise === null ? (
                <span className="text-ink-3">—</span>
              ) : (
                <span className="num">{money(s.valueAtCostPaise)}</span>
              ),
            actions: (
              <span className="flex flex-wrap gap-1.5 md:justify-end">
                <Link
                  href={`/inventory/stock-in/new?variant=${s.variantId}`}
                  className={buttonClass({ variant: "secondary", size: "sm" })}
                  aria-label={ta("admin.inventory.stock.stockInFor", {
                    name: `${s.title}, ${s.variantLabel}`,
                  })}
                >
                  <ArrowDown size={14} aria-hidden />
                  {ta("admin.inventory.stock.stockIn")}
                </Link>
                <Link
                  href={`/inventory/adjustments?new=1&variant=${s.variantId}`}
                  className={buttonClass({ variant: "ghost", size: "sm" })}
                  aria-label={ta("admin.inventory.stock.adjustFor", {
                    name: `${s.title}, ${s.variantLabel}`,
                  })}
                >
                  <Sliders size={14} aria-hidden />
                  {ta("admin.inventory.stock.adjust")}
                </Link>
              </span>
            ),
          },
        }))}
        pagination={{ page, pageSize: 25, total: r.total }}
        exportKind="inventory_stock"
        empty={{
          icon: <Package size={40} aria-hidden />,
          title: ta("admin.inventory.stock.empty"),
          body: ta("admin.inventory.stock.emptyBody"),
          action: (
            <Link href="/own-store/new" className={buttonClass({ variant: "primary" })}>
              {ta("admin.inventory.stock.emptyAction")}
            </Link>
          ),
        }}
      />
    </>
  );
}
