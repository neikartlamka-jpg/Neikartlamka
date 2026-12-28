import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDown, Truck } from "@phosphor-icons/react/ssr";
import { RECEIPT_STATUSES } from "@toumun/contracts";
import { buttonClass } from "@toumun/ui-web";
import { DataTable, tableParams } from "@/components/data-table";
import { HelpLink } from "@/components/help-link";
import { InventoryNav } from "@/components/inventory/inventory-nav";
import { Chip, FilterTabs, PageHeader, withParams } from "@/components/ui";
import { dateShort, money, time } from "@/lib/format";
import { isoDateOr, pageOf, RECEIPT_TONE, uuidOr } from "@/lib/inventory";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.inventory.stockIn.title") };

const PATH = "/inventory/stock-in";

export default async function StockInListPage({ searchParams }: PageProps<"/inventory/stock-in">) {
  await requirePermission("inventory.manage");
  const params = tableParams(await searchParams);
  const status = RECEIPT_STATUSES.find((s) => s === params.status);
  const page = pageOf(params.page);
  const api = (await userApi()).admin.inventory;
  const [r, suppliers] = await Promise.all([
    api.receipts({
      q: params.q,
      status,
      supplierId: uuidOr(params.supplierId),
      from: isoDateOr(params.from),
      to: isoDateOr(params.to),
      page,
      pageSize: 25,
    }),
    api.suppliers({ archived: false, page: 1, pageSize: 100 }),
  ]);

  return (
    <>
      <PageHeader
        title={ta("admin.inventory.stockIn.title")}
        description={ta("admin.inventory.stockIn.desc")}
        crumbs={[{ label: ta("admin.route.inventory.title"), href: "/inventory" }]}
        meta={<HelpLink article="stock-in" topic={ta("admin.inventory.stockIn.title")} />}
        actions={
          <Link href="/inventory/stock-in/new" className={buttonClass({ variant: "primary" })}>
            <ArrowDown size={18} aria-hidden />
            {ta("admin.inventory.stockIn.new")}
          </Link>
        }
      />
      <InventoryNav current="stockIn" />
      <DataTable
        id="inventory-receipts"
        caption={ta("admin.inventory.stockIn.caption")}
        path={PATH}
        params={params}
        tabs={
          <FilterTabs
            label={ta("admin.inventory.stockIn.tabs")}
            tabs={[undefined, ...RECEIPT_STATUSES].map((s) => ({
              href: withParams(PATH, { q: params.q, supplierId: params.supplierId }, { status: s }),
              label: ta(`admin.inventory.stockIn.status.${s ?? "all"}`),
              current: status === s,
            }))}
          />
        }
        search={{ placeholder: ta("admin.inventory.stockIn.search") }}
        filters={[
          ...(suppliers.items.length
            ? [
                {
                  type: "select" as const,
                  key: "supplierId",
                  label: ta("admin.inventory.common.supplier"),
                  options: suppliers.items.map((s) => ({ value: s.id, label: s.name })),
                },
              ]
            : []),
          {
            type: "date-range",
            key: "dates",
            label: ta("admin.inventory.stockIn.col.received"),
            fromKey: "from",
            toKey: "to",
          },
        ]}
        columns={[
          { key: "number", header: ta("admin.inventory.stockIn.col.number"), primary: true },
          { key: "supplier", header: ta("admin.inventory.common.supplier") },
          { key: "bill", header: ta("admin.inventory.stockIn.col.bill") },
          { key: "place", header: ta("admin.inventory.common.place"), hidden: true },
          { key: "items", header: ta("admin.inventory.stockIn.col.items"), numeric: true },
          { key: "units", header: ta("admin.inventory.stockIn.col.units"), numeric: true },
          { key: "cost", header: ta("admin.inventory.stockIn.col.cost"), numeric: true },
          { key: "received", header: ta("admin.inventory.stockIn.col.received") },
        ]}
        rows={r.items.map((x) => ({
          id: x.id,
          href: `/inventory/stock-in/${x.id}`,
          label: x.receiptNo,
          cells: {
            number: (
              <span className="flex flex-wrap items-center gap-2">
                <Link
                  href={`/inventory/stock-in/${x.id}`}
                  className="num font-semibold text-navy hover:underline"
                >
                  {x.receiptNo}
                </Link>
                <Chip tone={RECEIPT_TONE[x.status]}>
                  {ta(`admin.inventory.stockIn.status.${x.status}`)}
                </Chip>
              </span>
            ),
            supplier: x.supplierName ?? (
              <span className="text-ink-3">{ta("admin.inventory.common.noSupplier")}</span>
            ),
            bill: x.billNo ? (
              <span className="num">
                {x.billNo}
                {x.billDate ? (
                  <span className="block text-caption text-ink-3">{dateShort(x.billDate)}</span>
                ) : null}
              </span>
            ) : (
              <span className="text-ink-3">{ta("admin.inventory.stockIn.noBill")}</span>
            ),
            place: x.locationName,
            items: <span className="num">{x.itemCount}</span>,
            units: <span className="num">{x.units.toLocaleString("en-IN")}</span>,
            cost: <span className="num font-medium">{money(x.totalCostPaise)}</span>,
            received: x.postedAt ? (
              <span className="num">
                {dateShort(x.postedAt)} <span className="text-ink-3">{time(x.postedAt)}</span>
              </span>
            ) : (
              <span className="text-ink-3">—</span>
            ),
          },
        }))}
        pagination={{ page, pageSize: 25, total: r.total }}
        empty={{
          icon: <Truck size={40} aria-hidden />,
          title: ta("admin.inventory.stockIn.empty"),
          body: ta("admin.inventory.stockIn.emptyBody"),
          action: (
            <Link href="/inventory/stock-in/new" className={buttonClass({ variant: "primary" })}>
              {ta("admin.inventory.stockIn.new")}
            </Link>
          ),
        }}
      />
    </>
  );
}
