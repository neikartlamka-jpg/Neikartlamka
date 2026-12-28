import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus, Storefront } from "@phosphor-icons/react/ssr";
import { CATALOG_PRODUCT_FILTERS, type CatalogProductRow } from "@toumun/contracts";
import { buttonClass, cn } from "@toumun/ui-web";
import { DataTable, tableParams, tableSort, type Row } from "@/components/data-table";
import { MediaFrame } from "@/components/media-frame";
import { HideProduct, RestoreProduct } from "@/components/product-actions";
import { FlagChip, SecondHandChip } from "@/components/product-view";
import { FilterTabs, PageHeader, ProductChip, withParams } from "@/components/ui";
import { ago, money } from "@/lib/format";
import { routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";

export const metadata: Metadata = { title: ta("admin.prod.list.metaTitle") };

type Filter = (typeof CATALOG_PRODUCT_FILTERS)[number];
const FILTER_LABEL: Record<Filter, string> = {
  all: ta("admin.prod.filter.all"),
  live: ta("admin.prod.filter.live"),
  waiting: ta("admin.prod.filter.waiting"),
  changes: ta("admin.prod.filter.changes"),
  hidden: ta("admin.prod.filter.hidden"),
  rejected: ta("admin.prod.filter.rejected"),
  draft: ta("admin.prod.filter.draft"),
  flagged: ta("admin.prod.filter.flagged"),
};
const URGENT = new Set<Filter>(["waiting", "changes", "flagged"]);
const SORTS = ["updated", "title", "price", "sold", "stock"] as const;
const UUID = /^[0-9a-f-]{36}$/;

function Actions({ p }: { p: CatalogProductRow }) {
  // archived = the seller hid it; rejected = staff took it off (or did not approve it). Restore works for both.
  if (p.status === "archived" || p.status === "rejected") return <RestoreProduct id={p.id} />;
  if (p.status === "active" || p.status === "pending_review")
    return <HideProduct id={p.id} title={p.title} />;
  return null;
}

export default async function ProductsPage({ searchParams }: PageProps<"/products">) {
  const params = tableParams(await searchParams);
  // Older links (dashboard, bookmarks) used ?queue=: waiting ones now live in the approval queue.
  if (params.queue === "new") redirect("/products/approvals?kind=new");
  if (params.queue === "edits") redirect("/products/approvals?kind=change");
  if (params.queue === "live" || params.queue === "rejected")
    redirect(withParams("/products", { ...params, queue: undefined }, { filter: params.queue }));
  const filter: Filter = CATALOG_PRODUCT_FILTERS.find((f) => f === params.filter) ?? "all";
  const { sort, dir } = tableSort(params, SORTS);
  const page = Math.min(1000, Math.max(1, Number(params.page) || 1));
  const sellerId = params.sellerId && UUID.test(params.sellerId) ? params.sellerId : undefined;
  const categoryId = params.category && UUID.test(params.category) ? params.category : undefined;
  const api = (await userApi()).admin.catalog;
  const [r, categories] = await Promise.all([
    api.products({
      q: params.q?.slice(0, 80),
      filter,
      sellerId,
      categoryId,
      secondHand: params.used === "1" ? true : undefined,
      sort: sort as (typeof SORTS)[number] | undefined,
      dir,
      page,
      pageSize: 25,
    }),
    api.categories({}).catch(() => []),
  ]);

  // Leaf categories, as "Parent › Child", for the filter.
  const parentOf = new Map(categories.map((c) => [c.id, c]));
  const categoryOptions = categories
    .filter((c) => !categories.some((x) => x.parentId === c.id))
    .map((c) => {
      const parent = c.parentId ? parentOf.get(c.parentId) : undefined;
      return { value: c.id, label: parent ? `${parent.name} › ${c.name}` : c.name };
    })
    .sort((a, b) => a.label.localeCompare(b.label));

  const tabBase = { ...params, filter: undefined, page: undefined };
  const waitingCount = r.counts.waiting + r.counts.changes;

  const rows: Row[] = r.items.map((p) => ({
    id: p.id,
    href: `/products/${p.id}`,
    label: p.title,
    tone: p.flags.length
      ? "danger"
      : p.hasPendingChanges || p.status === "pending_review"
        ? "warning"
        : undefined,
    cells: {
      title: (
        <div className="flex min-w-0 items-center gap-3 md:min-w-48">
          <MediaFrame src={p.imageKey} alt="" ratio="1/1" sizes="96px" className="w-12 shrink-0" />
          <div className="min-w-0">
            <Link
              href={`/products/${p.id}`}
              className="line-clamp-2 font-medium break-words text-ink hover:text-navy hover:underline"
            >
              {p.title}
            </Link>
            {p.brand ? <p className="truncate text-caption text-ink-3">{p.brand}</p> : null}
          </div>
        </div>
      ),
      shop: (
        <span className="flex min-w-0 flex-col">
          <Link
            href={`/sellers/${p.sellerId}`}
            className="truncate text-ink-2 hover:text-ink hover:underline"
          >
            {p.storeName}
          </Link>
          {p.isPlatformOwned ? (
            <span className="text-caption text-ink-3">{ta("admin.prod.list.ownShop")}</span>
          ) : null}
        </span>
      ),
      category: <span className="text-ink-2">{p.categoryName}</span>,
      price:
        p.pricePaise !== null ? (
          <span className="flex flex-col items-start md:items-end">
            <span className="font-medium">{money(p.pricePaise)}</span>
            {p.mrpPaise && p.mrpPaise > p.pricePaise ? (
              <span className="text-caption text-ink-3 line-through">{money(p.mrpPaise)}</span>
            ) : null}
          </span>
        ) : (
          <span className="text-ink-3">{ta("admin.prod.list.noPrice")}</span>
        ),
      stock: (
        <span className={cn(p.onHand === 0 && "font-medium text-danger")}>
          {p.onHand === 0 ? ta("admin.prod.list.outOfStock") : p.onHand.toLocaleString("en-IN")}
        </span>
      ),
      sold: p.soldCount.toLocaleString("en-IN"),
      status: (
        <span className="flex min-w-0 flex-wrap gap-1.5">
          <ProductChip status={p.status} pending={p.hasPendingChanges} />
          {p.isSecondHand ? <SecondHandChip /> : null}
          {p.flags.map((f) => (
            <FlagChip key={f} keyword={f} />
          ))}
        </span>
      ),
      updated: <span className="whitespace-nowrap text-ink-2">{ago(p.updatedAt)}</span>,
      actions: <Actions p={p} />,
    },
  }));

  const header = routeHeader("products");
  return (
    <>
      <PageHeader
        {...header}
        actions={
          <>
            <Link href="/products/new" className={buttonClass({ variant: "secondary" })}>
              <Plus size={16} aria-hidden />
              {ta("admin.prod.list.addForSeller")}
            </Link>
            {waitingCount > 0 ? (
              <Link href="/products/approvals" className={buttonClass({ variant: "primary" })}>
                {ta("admin.prod.list.reviewWaiting", { count: waitingCount })}
              </Link>
            ) : null}
          </>
        }
      />
      {sellerId ? (
        <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line bg-surface px-4 py-2.5 text-body-sm text-ink-2">
          <Storefront size={18} aria-hidden className="shrink-0 text-ink-3" />
          <span className="min-w-0 flex-1">
            {r.items[0]
              ? ta("admin.prod.list.oneShop", { shop: r.items[0].storeName })
              : ta("admin.prod.list.oneShopUnknown")}
          </span>
          <Link
            href={withParams("/products", { ...params, sellerId: undefined, page: undefined }, {})}
            className="inline-flex h-11 items-center font-medium text-navy hover:underline"
          >
            {ta("admin.prod.list.allShops")}
          </Link>
        </p>
      ) : null}
      <DataTable
        id="products"
        exportKind="products"
        caption={ta("admin.prod.list.caption", { filter: FILTER_LABEL[filter] })}
        path="/products"
        params={params}
        tabs={
          <FilterTabs
            label={ta("admin.prod.list.filtersLabel")}
            tabs={CATALOG_PRODUCT_FILTERS.map((f) => ({
              href: withParams("/products", tabBase, { filter: f === "all" ? undefined : f }),
              label: FILTER_LABEL[f],
              count: r.counts[f],
              current: filter === f,
              urgent: URGENT.has(f),
            }))}
          />
        }
        search={{ placeholder: ta("admin.prod.list.search") }}
        filters={[
          ...(categoryOptions.length
            ? [
                {
                  type: "select" as const,
                  key: "category",
                  label: ta("admin.prod.list.category"),
                  options: categoryOptions,
                },
              ]
            : []),
          { type: "toggle", key: "used", label: ta("admin.prod.list.secondHandOnly"), value: "1" },
        ]}
        columns={[
          {
            key: "title",
            header: ta("admin.prod.col.product"),
            primary: true,
            sortable: true,
            width: "32%",
          },
          { key: "shop", header: ta("admin.prod.col.shop") },
          { key: "category", header: ta("admin.prod.col.category"), hidden: true },
          { key: "price", header: ta("admin.prod.col.price"), numeric: true, sortable: true },
          { key: "stock", header: ta("admin.prod.col.stock"), numeric: true, sortable: true },
          {
            key: "sold",
            header: ta("admin.prod.col.sold"),
            numeric: true,
            sortable: true,
            hidden: true,
          },
          { key: "status", header: ta("admin.prod.col.status") },
          { key: "updated", header: ta("admin.prod.col.updated"), numeric: true, sortable: true },
          {
            key: "actions",
            header: ta("admin.prod.col.actions"),
            card: "full",
            hideable: false,
            srOnlyHeader: true,
          },
        ]}
        rows={rows}
        pagination={{ page: r.page, pageSize: r.pageSize, total: r.total }}
        empty={
          filter !== "all"
            ? {
                title: ta("admin.prod.list.emptyTab", { filter: FILTER_LABEL[filter] }),
                body: ta("admin.prod.list.emptyTabBody"),
              }
            : {
                title: ta("admin.prod.list.emptyTitle"),
                body: ta("admin.prod.list.emptyBody"),
                action: (
                  <Link href="/products/new" className={buttonClass({ variant: "secondary" })}>
                    <Plus size={16} aria-hidden />
                    {ta("admin.prod.list.addForSeller")}
                  </Link>
                ),
              }
        }
        emptyFiltered={{
          title: ta("admin.prod.list.noMatch"),
          body: ta("admin.prod.list.noMatchBody"),
        }}
      />
    </>
  );
}
