import type { Metadata } from "next";
import Link from "next/link";
import { Stack } from "@phosphor-icons/react/ssr";
import { buttonClass } from "@toumun/ui-web";
import { Empty, LinkTabs, PageHeader } from "@/components/hub";
import { StockTable } from "@/components/stock-table";
import { requirePermission, userApi } from "@/lib/session";
import { ts } from "@toumun/i18n/seller";

export const metadata: Metadata = { title: ts("seller.stock.title") };
const FILTERS = [
  { key: "all", label: ts("seller.stock.filterAll") },
  { key: "low", label: ts("seller.stock.runningLow") },
  { key: "out", label: ts("seller.stock.outOfStock") },
] as const;

export default async function StockPage({ searchParams }: PageProps<"/stock">) {
  await requirePermission("catalog");
  const sp = await searchParams;
  const filter = FILTERS.find((f) => f.key === sp.filter)?.key ?? "all";
  const api = await userApi();
  const lists = await Promise.all(FILTERS.map((f) => api.stock.list({ filter: f.key })));
  const rows = lists[FILTERS.findIndex((f) => f.key === filter)]!;
  return (
    <div>
      <PageHeader
        title={ts("seller.stock.title")}
        description={ts("seller.stock.description")}
        actions={
          <Link
            href="/reports#stockr"
            className={buttonClass({ variant: "secondary", size: "sm" })}
          >
            {ts("seller.stock.valueReport")}
          </Link>
        }
      />
      <div className="rounded-sm border border-line bg-surface">
        <LinkTabs
          label={ts("seller.stock.filterLabel")}
          current={filter}
          className="mx-0 px-4 md:px-4"
          items={FILTERS.map((f, i) => ({
            key: f.key,
            label: f.label,
            href: f.key === "all" ? "/stock" : `/stock?filter=${f.key}`,
            count: lists[i]!.length,
            urgent: f.key !== "all",
          }))}
        />
        {rows.length === 0 ? (
          <Empty
            icon={<Stack size={24} aria-hidden />}
            title={filter === "all" ? ts("seller.stock.emptyTitle") : ts("seller.stock.emptyFilteredTitle")}
            body={
              filter === "all"
                ? ts("seller.stock.emptyBody")
                : ts("seller.stock.emptyFilteredBody")
            }
            action={
              filter === "all" ? (
                <Link href="/products/new" className={buttonClass({ size: "sm" })}>
                  {ts("seller.products.addTitle")}
                </Link>
              ) : null
            }
          />
        ) : (
          <StockTable key={filter} rows={rows} />
        )}
      </div>
    </div>
  );
}
