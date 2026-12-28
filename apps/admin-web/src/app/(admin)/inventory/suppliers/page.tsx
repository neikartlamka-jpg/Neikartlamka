import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { AddressBook } from "@phosphor-icons/react/ssr";
import { DataTable, tableParams } from "@/components/data-table";
import { HelpLink } from "@/components/help-link";
import { InventoryNav } from "@/components/inventory/inventory-nav";
import {
  ArchiveSupplierButton,
  EditSupplierButton,
  NewSupplierButton,
} from "@/components/inventory/supplier-actions";
import { FilterTabs, PageHeader, withParams } from "@/components/ui";
import { dateShort, money, phone } from "@/lib/format";
import { pageOf } from "@/lib/inventory";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.inventory.suppliers.title") };

const PATH = "/inventory/suppliers";

export default async function SuppliersPage({ searchParams }: PageProps<"/inventory/suppliers">) {
  await requirePermission("inventory.manage");
  const params = tableParams(await searchParams);
  const archived = params.archived === "1";
  const page = pageOf(params.page);
  const r = await (
    await userApi()
  ).admin.inventory.suppliers({ q: params.q, archived, page, pageSize: 25 });

  return (
    <>
      <PageHeader
        title={ta("admin.inventory.suppliers.title")}
        description={ta("admin.inventory.suppliers.desc")}
        crumbs={[{ label: ta("admin.route.inventory.title"), href: "/inventory" }]}
        meta={<HelpLink article="suppliers" topic={ta("admin.inventory.suppliers.title")} />}
        actions={<NewSupplierButton />}
      />
      <InventoryNav current="suppliers" />
      <DataTable
        id="inventory-suppliers"
        caption={ta("admin.inventory.suppliers.caption")}
        path={PATH}
        params={params}
        tabs={
          <FilterTabs
            label={ta("admin.inventory.suppliers.tabs")}
            tabs={[
              {
                href: withParams(PATH, { q: params.q }, {}),
                label: ta("admin.inventory.suppliers.current"),
                current: !archived,
                count: archived ? undefined : r.total,
              },
              {
                href: withParams(PATH, { q: params.q }, { archived: "1" }),
                label: ta("admin.inventory.suppliers.archivedTab"),
                current: archived,
                count: r.archivedCount,
              },
            ]}
          />
        }
        search={{ placeholder: ta("admin.inventory.suppliers.search") }}
        columns={[
          { key: "name", header: ta("admin.inventory.suppliers.col.name"), primary: true },
          { key: "phone", header: ta("admin.inventory.suppliers.col.phone") },
          { key: "supplies", header: ta("admin.inventory.suppliers.col.supplies") },
          {
            key: "receipts",
            header: ta("admin.inventory.suppliers.col.receipts"),
            numeric: true,
          },
          { key: "bought", header: ta("admin.inventory.suppliers.col.bought"), numeric: true },
          { key: "last", header: ta("admin.inventory.suppliers.col.last") },
          {
            key: "actions",
            header: ta("admin.inventory.stock.col.actions"),
            srOnlyHeader: true,
            card: "full",
            hideable: false,
          },
        ]}
        rows={r.items.map((s) => ({
          id: s.id,
          href: `/inventory/suppliers/${s.id}`,
          label: s.name,
          cells: {
            name: (
              <span className="block min-w-0">
                <Link
                  href={`/inventory/suppliers/${s.id}`}
                  className="font-semibold text-navy hover:underline"
                >
                  {s.name}
                </Link>
                {s.gstin ? (
                  <span className="num block text-caption text-ink-3">{s.gstin}</span>
                ) : null}
              </span>
            ),
            phone: s.phone ? (
              <a href={`tel:${s.phone}`} className="num whitespace-nowrap hover:underline">
                {phone(s.phone)}
              </a>
            ) : (
              <span className="text-ink-3">—</span>
            ),
            supplies: s.supplies ? (
              <span className="line-clamp-2 max-w-72">{s.supplies}</span>
            ) : (
              <span className="text-ink-3">—</span>
            ),
            receipts: <span className="num">{s.receipts}</span>,
            bought: <span className="num">{money(s.totalBoughtPaise)}</span>,
            last: s.lastReceivedAt ? (
              <span className="num">{dateShort(s.lastReceivedAt)}</span>
            ) : (
              <span className="text-ink-3">{ta("admin.inventory.suppliers.never")}</span>
            ),
            actions: (
              <span className="flex flex-wrap gap-1.5 md:justify-end">
                <EditSupplierButton supplier={s} size="sm" />
                <ArchiveSupplierButton id={s.id} name={s.name} archived={s.archived} size="sm" />
              </span>
            ),
          },
        }))}
        pagination={{ page, pageSize: 25, total: r.total }}
        empty={
          archived
            ? {
                icon: <AddressBook size={40} aria-hidden />,
                title: ta("admin.inventory.suppliers.emptyArchived"),
              }
            : {
                icon: <AddressBook size={40} aria-hidden />,
                title: ta("admin.inventory.suppliers.empty"),
                body: ta("admin.inventory.suppliers.emptyBody"),
                action: <NewSupplierButton />,
              }
        }
      />
    </>
  );
}
