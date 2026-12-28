import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { Package, Plus } from "@phosphor-icons/react/ssr";
import { OWN_PRODUCT_FILTERS } from "@toumun/contracts";
import { buttonClass, cn } from "@toumun/ui-web";
import { DataTable, tableParams, tableSort, type Row } from "@/components/data-table";
import { HelpLink } from "@/components/help-link";
import { MediaFrame } from "@/components/media-frame";
import { ownStoreCrumbs, pctText, StockChip } from "@/components/own-store/bits";
import { OwnStoreNav } from "@/components/own-store/own-store-nav";
import { FilterTabs, PageHeader, ProductChip, withParams } from "@/components/ui";
import { ago, money } from "@/lib/format";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.ownStore.products.title") };

type Filter = (typeof OWN_PRODUCT_FILTERS)[number];
const FILTER_LABEL: Record<Filter, string> = {
  all: ta("admin.ownStore.products.filter.all"),
  active: ta("admin.ownStore.products.filter.active"),
  draft: ta("admin.ownStore.products.filter.draft"),
  archived: ta("admin.ownStore.products.filter.archived"),
  low: ta("admin.ownStore.products.filter.low"),
  out: ta("admin.ownStore.products.filter.out"),
};
const SORTS = ["updated", "title", "price", "stock", "sold"] as const;

export default async function OwnStoreProductsPage({
  searchParams,
}: PageProps<"/own-store/products">) {
  await requirePermission("catalog.manage");
  const params = tableParams(await searchParams);
  const filter: Filter = OWN_PRODUCT_FILTERS.find((f) => f === params.filter) ?? "all";
  const { sort, dir } = tableSort(params, SORTS);
  const page = Math.min(1000, Math.max(1, Number(params.page) || 1));
  const r = await (
    await userApi()
  ).admin.ownStore.products({
    q: params.q?.slice(0, 80) || undefined,
    filter,
    sort: (sort as (typeof SORTS)[number] | undefined) ?? "updated",
    dir: sort ? dir : "desc",
    page,
    pageSize: 25,
  });
  const tabBase = { ...params, filter: undefined, page: undefined };

  const rows: Row[] = r.items.map((p) => ({
    id: p.id,
    href: `/own-store/products/${p.id}`,
    label: p.title,
    tone:
      p.status === "active" && p.stock === "out"
        ? "danger"
        : p.status === "active" && p.stock === "low"
          ? "warning"
          : undefined,
    cells: {
      title: (
        <div className="flex min-w-0 items-center gap-3">
          <MediaFrame src={p.imageKey} alt="" ratio="1/1" sizes="96px" className="w-12 shrink-0" />
          <div className="min-w-0">
            <Link
              href={`/own-store/products/${p.id}`}
              className="line-clamp-2 font-medium break-words text-ink hover:text-navy hover:underline"
            >
              {p.title}
            </Link>
            <p className="truncate text-caption text-ink-3">
              {[
                p.brand,
                p.categoryName,
                ta("admin.ownStore.products.sizes", { count: p.variantCount }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
        </div>
      ),
      status: <ProductChip status={p.status} />,
      price:
        p.pricePaise !== null ? (
          <span className="flex flex-col items-end">
            <span className="font-medium">{money(p.pricePaise)}</span>
            {p.mrpPaise && p.mrpPaise > p.pricePaise ? (
              <span className="text-caption text-ink-3 line-through">{money(p.mrpPaise)}</span>
            ) : null}
          </span>
        ) : (
          <span className="text-ink-3">{ta("admin.ownStore.products.noPrice")}</span>
        ),
      cost:
        p.costPaise !== null ? (
          money(p.costPaise)
        ) : (
          <span className="text-ink-3">{ta("admin.ownStore.products.noCost")}</span>
        ),
      margin: (
        <span className={cn(p.marginPct !== null && p.marginPct < 0 && "font-medium text-danger")}>
          {pctText(p.marginPct)}
        </span>
      ),
      stock: (
        <span className="flex flex-col items-end gap-1">
          <span className={cn("font-medium", p.stock === "out" && "text-danger")}>
            {p.available.toLocaleString("en-IN")}
          </span>
          {p.stock !== "ok" ? <StockChip stock={p.stock} /> : null}
          {p.held > 0 ? (
            <span className="text-caption whitespace-nowrap text-ink-3">
              {ta("admin.ownStore.products.held", { count: p.held })}
            </span>
          ) : null}
        </span>
      ),
      sold: p.soldLast30.toLocaleString("en-IN"),
      updated: <span className="whitespace-nowrap text-ink-2">{ago(p.updatedAt)}</span>,
    },
  }));

  const addLink = (variant: "primary" | "secondary") => (
    <Link href="/own-store/new" className={buttonClass({ variant })}>
      <Plus size={16} aria-hidden />
      {ta("admin.ownStore.addProduct")}
    </Link>
  );

  return (
    <>
      <PageHeader
        title={ta("admin.ownStore.products.title")}
        description={ta("admin.ownStore.products.desc")}
        crumbs={ownStoreCrumbs()}
        meta={<HelpLink article="own-store" topic={ta("admin.ownStore.help")} />}
        actions={addLink("primary")}
      />
      <OwnStoreNav current="products" />
      <DataTable
        id="own-store-products"
        caption={ta("admin.ownStore.products.caption", { filter: FILTER_LABEL[filter] })}
        path="/own-store/products"
        params={params}
        tabs={
          <FilterTabs
            label={ta("admin.ownStore.products.filtersLabel")}
            tabs={OWN_PRODUCT_FILTERS.map((f) => ({
              href: withParams("/own-store/products", tabBase, {
                filter: f === "all" ? undefined : f,
              }),
              label: FILTER_LABEL[f],
              count: r.counts[f],
              current: filter === f,
              urgent: f === "out" || f === "low",
            }))}
          />
        }
        search={{ placeholder: ta("admin.ownStore.products.search") }}
        columns={[
          {
            key: "title",
            header: ta("admin.ownStore.products.col.product"),
            primary: true,
            sortable: true,
            width: "34%",
          },
          { key: "status", header: ta("admin.ownStore.products.col.status") },
          {
            key: "price",
            header: ta("admin.ownStore.products.col.price"),
            numeric: true,
            sortable: true,
          },
          { key: "cost", header: ta("admin.ownStore.products.col.cost"), numeric: true },
          { key: "margin", header: ta("admin.ownStore.products.col.margin"), numeric: true },
          {
            key: "stock",
            header: ta("admin.ownStore.products.col.stock"),
            numeric: true,
            sortable: true,
          },
          {
            key: "sold",
            header: ta("admin.ownStore.products.col.sold"),
            numeric: true,
            sortable: true,
          },
          {
            key: "updated",
            header: ta("admin.ownStore.products.col.updated"),
            numeric: true,
            sortable: true,
            hidden: true,
          },
        ]}
        rows={rows}
        pagination={{ page: r.page, pageSize: r.pageSize, total: r.total }}
        empty={
          filter === "all"
            ? {
                icon: <Package size={40} aria-hidden />,
                title: ta("admin.ownStore.products.emptyTitle"),
                body: ta("admin.ownStore.products.emptyBody"),
                action: addLink("secondary"),
              }
            : {
                title: ta("admin.ownStore.products.emptyTab", { filter: FILTER_LABEL[filter] }),
                body: ta("admin.ownStore.products.emptyTabBody"),
              }
        }
      />
    </>
  );
}
