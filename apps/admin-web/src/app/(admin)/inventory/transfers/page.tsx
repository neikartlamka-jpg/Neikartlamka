import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowsLeftRight, Plus } from "@phosphor-icons/react/ssr";
import { TRANSFER_STATUSES } from "@toumun/contracts";
import { buttonClass } from "@toumun/ui-web";
import { DataTable, tableParams } from "@/components/data-table";
import { HelpLink } from "@/components/help-link";
import { InventoryNav } from "@/components/inventory/inventory-nav";
import { Chip, FilterTabs, PageHeader, withParams } from "@/components/ui";
import { dateShort } from "@/lib/format";
import { pageOf, TRANSFER_TONE } from "@/lib/inventory";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.inventory.transfers.title") };

const PATH = "/inventory/transfers";

export default async function TransfersPage({ searchParams }: PageProps<"/inventory/transfers">) {
  await requirePermission("inventory.manage");
  const params = tableParams(await searchParams);
  const status = TRANSFER_STATUSES.find((s) => s === params.status);
  const page = pageOf(params.page);
  const api = (await userApi()).admin.inventory;
  const [r, places] = await Promise.all([
    api.transfers({ status, page, pageSize: 25 }),
    api.locations({}),
  ]);
  const enoughPlaces = places.filter((p) => p.isActive).length > 1;
  const all = Object.values(r.counts).reduce((s, n) => s + n, 0);
  const action = enoughPlaces ? (
    <Link href="/inventory/transfers/new" className={buttonClass({ variant: "primary" })}>
      <Plus size={18} aria-hidden />
      {ta("admin.inventory.transfers.new")}
    </Link>
  ) : (
    <Link href="/inventory/locations" className={buttonClass({ variant: "secondary" })}>
      {ta("admin.inventory.locations.new")}
    </Link>
  );

  return (
    <>
      <PageHeader
        title={ta("admin.inventory.transfers.title")}
        description={ta("admin.inventory.transfers.desc")}
        crumbs={[{ label: ta("admin.route.inventory.title"), href: "/inventory" }]}
        meta={<HelpLink article="stock-transfers" topic={ta("admin.inventory.transfers.title")} />}
        actions={action}
      />
      <InventoryNav current="transfers" />
      {!enoughPlaces ? (
        <p className="mb-4 rounded-md border border-line bg-info-subtle px-4 py-3 text-body-sm text-ink">
          {ta("admin.inventory.transfers.needPlaces")}
        </p>
      ) : null}
      <DataTable
        id="inventory-transfers"
        caption={ta("admin.inventory.transfers.caption")}
        path={PATH}
        params={params}
        tabs={
          <FilterTabs
            label={ta("admin.inventory.transfers.tabs")}
            tabs={[undefined, ...TRANSFER_STATUSES].map((s) => ({
              href: withParams(PATH, {}, { status: s }),
              label: ta(`admin.inventory.transfers.status.${s ?? "all"}`),
              count: s ? r.counts[s] : all,
              current: status === s,
              urgent: s === "sent" && r.counts.sent > 0,
            }))}
          />
        }
        columns={[
          { key: "number", header: ta("admin.inventory.transfers.col.number"), primary: true },
          { key: "route", header: ta("admin.inventory.transfers.col.route") },
          { key: "items", header: ta("admin.inventory.stockIn.col.items"), numeric: true },
          { key: "units", header: ta("admin.inventory.transfers.col.units"), numeric: true },
          { key: "difference", header: ta("admin.inventory.transfers.col.difference") },
          { key: "created", header: ta("admin.inventory.transfers.col.created") },
        ]}
        rows={r.items.map((t) => ({
          id: t.id,
          href: `/inventory/transfers/${t.id}`,
          label: t.transferNo,
          tone: t.difference && t.difference < 0 ? "warning" : undefined,
          cells: {
            number: (
              <span className="flex flex-wrap items-center gap-2">
                <Link
                  href={`/inventory/transfers/${t.id}`}
                  className="num font-semibold text-navy hover:underline"
                >
                  {t.transferNo}
                </Link>
                <Chip tone={TRANSFER_TONE[t.status]}>
                  {ta(`admin.inventory.transfers.status.${t.status}`)}
                </Chip>
              </span>
            ),
            route: ta("admin.inventory.transfers.route", { from: t.fromName, to: t.toName }),
            items: <span className="num">{t.itemCount}</span>,
            units: (
              <span className="num">
                {t.unitsReceived !== null && t.unitsReceived !== t.unitsSent
                  ? `${t.unitsReceived} / ${t.unitsSent}`
                  : t.unitsSent.toLocaleString("en-IN")}
              </span>
            ),
            difference:
              t.difference === null ? (
                <span className="text-ink-3">—</span>
              ) : t.difference < 0 ? (
                <span className="text-danger">
                  {ta("admin.inventory.transfers.short", { count: -t.difference })}
                </span>
              ) : t.difference > 0 ? (
                <span className="text-warning">
                  {ta("admin.inventory.transfers.extra", { count: t.difference })}
                </span>
              ) : (
                <span className="text-success">{ta("admin.inventory.transfers.exact")}</span>
              ),
            created: (
              <span>
                <span className="num">{dateShort(t.createdAt)}</span>
                {t.createdBy ? (
                  <span className="block text-caption text-ink-3">{t.createdBy}</span>
                ) : null}
              </span>
            ),
          },
        }))}
        pagination={{ page, pageSize: 25, total: r.total }}
        empty={{
          icon: <ArrowsLeftRight size={40} aria-hidden />,
          title: ta("admin.inventory.transfers.empty"),
          body: ta("admin.inventory.transfers.emptyBody"),
          action,
        }}
      />
    </>
  );
}
