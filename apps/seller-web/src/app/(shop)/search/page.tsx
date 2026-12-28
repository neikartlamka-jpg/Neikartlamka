import type { Metadata } from "next";
import { ScrollRegion } from "@/components/scroll-region";
import Image from "next/image";
import Link from "next/link";
import { MagnifyingGlass } from "@phosphor-icons/react/ssr";
import { SELLER_TABS } from "@toumun/contracts";
import { cn } from "@toumun/ui-web";
import { Chip, Empty, PageHeader, Panel, td, th } from "@/components/hub";
import { HubSearch } from "@/components/top-bar";
import { ago, money } from "@/lib/format";
import { getShopHome, userApi } from "@/lib/session";
import { ts } from "@toumun/i18n/seller";

export const metadata: Metadata = { title: ts("seller.search.title") };

const TAB_LABEL = {
  new: ts("seller.orders.webTab.new"),
  preparing: ts("seller.orders.webTab.preparing"),
  ready: ts("seller.orders.webTab.ready"),
  history: ts("seller.orders.webTab.history"),
} as const;
type OrderTab = keyof typeof TAB_LABEL;
const tabTone = (tab: OrderTab) => (tab === "new" ? "navy" : tab === "history" ? "neutral" : "info");

export default async function SearchPage({ searchParams }: PageProps<"/search">) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const needle = q.toLowerCase();
  const api = await userApi();
  // Staff search only what their role can open.
  const { me } = await getShopHome();
  const canOrders = me.permissions.includes("orders");
  const canCatalog = me.permissions.includes("catalog");
  const [orderLists, products] =
    q.length >= 2
      ? await Promise.all([
          Promise.all(
            (canOrders ? SELLER_TABS : []).map((tab) =>
              api.seller.orders({ tab }).then((rows) => rows.map((o) => ({ ...o, tab }))),
            ),
          ),
          canCatalog ? api.seller.products({ q, filter: "all" }) : Promise.resolve([]),
        ])
      : [[], []];
  const orders = orderLists
    .flat()
    .filter((o) =>
      [o.subOrderNo, o.customerName, o.locality, ...o.items.map((i) => `${i.title} ${i.sku}`)]
        .join(" ")
        .toLowerCase()
        .includes(needle),
    )
    .slice(0, 25);

  return (
    <div>
      <PageHeader
        title={q ? ts("seller.search.resultsFor", { q }) : ts("seller.search.title")}
        description={ts("seller.search.description")}
      />
      <HubSearch id="search-q" defaultValue={q} className="max-w-xl mb-5 md:hidden" />
      {q.length < 2 ? (
        <div className="rounded-sm border border-line bg-surface">
          <Empty
            icon={<MagnifyingGlass size={24} aria-hidden />}
            title={ts("seller.search.tooShort")}
            body={ts("seller.search.tooShortBody")}
          />
        </div>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          <Panel title={ts("seller.search.ordersCount", { count: orders.length })} id="r-orders">
            {orders.length === 0 ? (
              <p className="px-4 py-8 text-center text-body-sm text-ink-2">{ts("seller.search.noOrders")}</p>
            ) : (
              <ScrollRegion className="overflow-x-auto" label={ts("seller.search.matchingOrders")}>
                <table className="w-full text-body-sm sm:min-w-[30rem]">
                  <caption className="sr-only">{ts("seller.search.matchingOrders")}</caption>
                  <thead>
                    <tr>
                      <th scope="col" className={th}>
                        {ts("seller.search.colOrder")}
                      </th>
                      <th scope="col" className={cn(th, "hidden sm:table-cell")}>
                        {ts("seller.search.colCustomer")}
                      </th>
                      <th scope="col" className={cn(th, "text-right")}>
                        {ts("seller.search.colTotal")}
                      </th>
                      <th scope="col" className={cn(th, "hidden sm:table-cell")}>
                        {ts("seller.search.colWhere")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {orders.map((o) => (
                      <tr key={o.id} className="hover:bg-canvas">
                        <th scope="row" className={cn(td, "text-left font-medium")}>
                          <Link
                            href={`/orders?tab=${o.tab}&q=${encodeURIComponent(o.subOrderNo)}`}
                            className="whitespace-nowrap text-navy tabular-nums hover:underline"
                          >
                            {o.subOrderNo}
                          </Link>
                          <span className="font-normal block text-caption text-ink-3">
                            {ago(o.placedAt)}
                          </span>
                          {/* Phones: customer and stage under the number instead of in their own columns. */}
                          <span className="font-normal mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 sm:hidden">
                            <Chip tone={tabTone(o.tab)}>{TAB_LABEL[o.tab]}</Chip>
                            <span className="text-caption text-ink-2">
                              {o.customerName}, {o.locality}
                            </span>
                          </span>
                        </th>
                        <td className={cn(td, "hidden text-ink-2 sm:table-cell")}>
                          {o.customerName}, {o.locality}
                        </td>
                        <td className={cn(td, "text-right font-semibold tabular-nums")}>
                          {money(o.totalPaise)}
                        </td>
                        <td className={cn(td, "hidden sm:table-cell")}>
                          <Chip tone={tabTone(o.tab)}>{TAB_LABEL[o.tab]}</Chip>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollRegion>
            )}
          </Panel>
          <Panel title={ts("seller.search.productsCount", { count: products.length })} id="r-products">
            {products.length === 0 ? (
              <p className="px-4 py-8 text-center text-body-sm text-ink-2">{ts("seller.search.noProducts")}</p>
            ) : (
              <ul className="divide-y divide-line">
                {products.slice(0, 25).map((p) => (
                  <li key={p.id}>
                    <Link
                      href={`/products/${p.id}`}
                      className="flex items-center gap-3 px-4 py-2.5 hover:bg-canvas"
                    >
                      <span className="relative size-10 shrink-0 overflow-hidden rounded-xs border border-line bg-sunken">
                        {p.imageKey ? (
                          <Image
                            src={p.imageKey}
                            alt=""
                            fill
                            sizes="40px"
                            className="object-cover"
                          />
                        ) : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-body-sm font-medium text-ink">
                          {p.title}
                        </span>
                        <span className="block truncate text-caption text-ink-3">
                          {p.category}, {p.variants.map((v) => v.sku).join(", ")}
                        </span>
                      </span>
                      <span className="text-body-sm font-semibold text-ink tabular-nums">
                        {p.variants[0] ? money(p.variants[0].pricePaise) : ""}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}
