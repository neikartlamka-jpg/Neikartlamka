import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { ClipboardText } from "@phosphor-icons/react/ssr";
import { COUNT_STATUSES } from "@toumun/contracts";
import { DataTable, tableParams } from "@/components/data-table";
import { HelpLink } from "@/components/help-link";
import { InventoryNav } from "@/components/inventory/inventory-nav";
import { StartCountButton } from "@/components/inventory/start-count";
import { Chip, FilterTabs, PageHeader, withParams } from "@/components/ui";
import { dateShort } from "@/lib/format";
import { COUNT_TONE, pageOf } from "@/lib/inventory";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.inventory.counts.title") };

const PATH = "/inventory/counts";

export default async function CountsPage({ searchParams }: PageProps<"/inventory/counts">) {
  await requirePermission("inventory.manage");
  const params = tableParams(await searchParams);
  const status = COUNT_STATUSES.find((s) => s === params.status);
  const page = pageOf(params.page);
  const api = (await userApi()).admin.inventory;
  const [r, places] = await Promise.all([
    api.counts({ status, page, pageSize: 25 }),
    api.locations({}),
  ]);

  return (
    <>
      <PageHeader
        title={ta("admin.inventory.counts.title")}
        description={ta("admin.inventory.counts.desc")}
        crumbs={[{ label: ta("admin.route.inventory.title"), href: "/inventory" }]}
        meta={<HelpLink article="stock-count" topic={ta("admin.inventory.counts.title")} />}
        actions={<StartCountButton places={places} />}
      />
      <InventoryNav current="counts" />
      <DataTable
        id="inventory-counts"
        caption={ta("admin.inventory.counts.caption")}
        path={PATH}
        params={params}
        tabs={
          <FilterTabs
            label={ta("admin.inventory.counts.tabs")}
            tabs={[undefined, ...COUNT_STATUSES].map((s) => ({
              href: withParams(PATH, {}, { status: s }),
              label: ta(`admin.inventory.counts.status.${s ?? "all"}`),
              current: status === s,
            }))}
          />
        }
        columns={[
          { key: "number", header: ta("admin.inventory.counts.col.number"), primary: true },
          { key: "place", header: ta("admin.inventory.common.place") },
          { key: "progress", header: ta("admin.inventory.counts.col.progress"), numeric: true },
          {
            key: "differences",
            header: ta("admin.inventory.counts.col.differences"),
            numeric: true,
          },
          { key: "started", header: ta("admin.inventory.counts.col.started") },
        ]}
        rows={r.items.map((c) => ({
          id: c.id,
          href: `/inventory/counts/${c.id}`,
          label: c.countNo,
          cells: {
            number: (
              <span className="flex flex-wrap items-center gap-2">
                <Link
                  href={`/inventory/counts/${c.id}`}
                  className="num font-semibold text-navy hover:underline"
                >
                  {c.countNo}
                </Link>
                <Chip tone={COUNT_TONE[c.status]}>
                  {ta(`admin.inventory.counts.status.${c.status}`)}
                </Chip>
              </span>
            ),
            place: c.locationName,
            progress: (
              <span className="num">
                {ta("admin.inventory.counts.progress", { counted: c.counted, items: c.items })}
              </span>
            ),
            differences: <span className="num">{c.differences}</span>,
            started: (
              <span>
                <span className="num">{dateShort(c.createdAt)}</span>
                {c.startedBy ? (
                  <span className="block text-caption text-ink-3">{c.startedBy}</span>
                ) : null}
              </span>
            ),
          },
        }))}
        pagination={{ page, pageSize: 25, total: r.total }}
        empty={{
          icon: <ClipboardText size={40} aria-hidden />,
          title: ta("admin.inventory.counts.empty"),
          body: ta("admin.inventory.counts.emptyBody"),
        }}
      />
    </>
  );
}
