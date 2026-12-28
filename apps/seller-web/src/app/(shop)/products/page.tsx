import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle, MagnifyingGlass, Package, Plus } from "@phosphor-icons/react/ssr";
import { buttonClass } from "@toumun/ui-web";
import { Empty, LinkTabs, PageHeader } from "@/components/hub";
import { ProductList } from "@/components/product-list";
import { requirePermission, userApi } from "@/lib/session";
import { ts } from "@toumun/i18n/seller";

export const metadata: Metadata = { title: ts("seller.products.title") };

const FILTERS = [
  { key: "all", label: ts("seller.common.all") },
  { key: "low", label: ts("seller.stock.runningLow") },
  { key: "out", label: ts("seller.stock.outOfStock") },
  { key: "hidden", label: ts("seller.products.statusArchived") },
] as const;
type Filter = (typeof FILTERS)[number]["key"];

export default async function ProductsPage({ searchParams }: PageProps<"/products">) {
  await requirePermission("catalog");
  const sp = await searchParams;
  const filter: Filter = FILTERS.find((f) => f.key === sp.filter)?.key ?? "all";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const api = await userApi();
  const lists = await Promise.all(FILTERS.map((f) => api.seller.products({ q, filter: f.key })));
  const counts = Object.fromEntries(FILTERS.map((f, i) => [f.key, lists[i]!.length])) as Record<
    Filter,
    number
  >;
  const products = lists[FILTERS.findIndex((f) => f.key === filter)]!;
  const href = (f: Filter) => {
    const p = new URLSearchParams();
    if (f !== "all") p.set("filter", f);
    if (q) p.set("q", q);
    const s = p.toString();
    return s ? `/products?${s}` : "/products";
  };
  return (
    <div>
      <PageHeader
        title={ts("seller.products.title")}
        description={ts("seller.products.listDescription")}
        actions={
          <>
            <Link href="/stock" className={buttonClass({ variant: "secondary", size: "sm" })}>
              {ts("seller.products.updateStock")}
            </Link>
            <Link href="/products/new" className={buttonClass({ size: "sm" })}>
              <Plus size={16} weight="bold" aria-hidden /> {ts("seller.products.addTitle")}
            </Link>
          </>
        }
      />
      {sp.draft ? (
        <p
          role="status"
          className="mb-4 flex items-center gap-2 rounded-sm border border-line bg-sunken px-4 py-3 text-body-sm text-ink-2"
        >
          <CheckCircle size={18} weight="fill" aria-hidden />
          {ts("seller.products.draftSaved")}
        </p>
      ) : null}
      {sp.added || sp.updated ? (
        <p
          role="status"
          className="mb-4 flex items-center gap-2 rounded-sm border border-success/30 bg-success-subtle px-4 py-3 text-body-sm text-success"
        >
          <CheckCircle size={18} weight="fill" aria-hidden />
          {sp.added
            ? ts("seller.products.sentForApproval")
            : ts("seller.products.changesSentForApproval")}
        </p>
      ) : null}

      <div className="rounded-sm border border-line bg-surface">
        <div className="flex flex-col gap-3 px-4 pt-3 md:flex-row md:items-center md:justify-between">
          <LinkTabs
            label={ts("seller.products.filterLabel")}
            current={filter}
            className="border-b-0 md:-mx-0"
            items={FILTERS.map((f) => ({
              key: f.key,
              label: f.label,
              href: href(f.key),
              count: counts[f.key],
              urgent: false,
            }))}
          />
          <form role="search" action="/products" className="relative pb-3 md:w-72 md:pb-0">
            {filter !== "all" ? <input type="hidden" name="filter" value={filter} /> : null}
            <label htmlFor="q" className="sr-only">
              {ts("seller.products.searchLabel")}
            </label>
            <MagnifyingGlass
              size={16}
              aria-hidden
              className="pointer-events-none absolute top-5 left-3 -translate-y-1/2 text-ink-3"
            />
            <input
              id="q"
              name="q"
              type="search"
              defaultValue={q}
              placeholder={ts("seller.products.searchPlaceholder")}
              className="h-10 w-full rounded-sm border border-control bg-surface pr-3 pl-9 text-body-sm text-ink placeholder:text-ink-3"
            />
          </form>
        </div>
        <p className="sr-only" aria-live="polite">
          {q
            ? ts("seller.products.countFor", { count: products.length, q })
            : ts("seller.products.count", { count: products.length })}
        </p>
        {products.length === 0 ? (
          <Empty
            className="border-t border-line md:border-t-0"
            icon={<Package size={24} aria-hidden />}
            title={
              q || filter !== "all"
                ? ts("seller.products.emptyNoMatch")
                : ts("seller.products.emptyFirst")
            }
            body={
              q
                ? ts("seller.products.emptyTryDifferent")
                : filter === "out" || filter === "low"
                  ? ts("seller.products.emptyNothingLow")
                  : filter === "hidden"
                    ? ts("seller.products.emptyHidden")
                    : ts("seller.products.emptyFirstBody")
            }
            action={
              q || filter !== "all" ? (
                <Link
                  href="/products"
                  className={buttonClass({ variant: "secondary", size: "sm" })}
                >
                  {ts("seller.products.showAll")}
                </Link>
              ) : (
                <Link href="/products/new" className={buttonClass({ size: "sm" })}>
                  <Plus size={16} weight="bold" aria-hidden /> {ts("seller.products.addTitle")}
                </Link>
              )
            }
          />
        ) : (
          // Re-mounted per filter and search, so a selection never carries over to another list.
          <ProductList key={`${filter}:${q}`} products={products} />
        )}
        {products.length > 0 ? (
          <p className="border-t border-line px-4 py-2.5 text-caption text-ink-3">
            {q
              ? ts("seller.products.showingFor", { count: products.length, q })
              : ts("seller.products.showing", { count: products.length })}
          </p>
        ) : null}
      </div>
    </div>
  );
}
