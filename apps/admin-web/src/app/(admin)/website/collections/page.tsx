import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { Plus, Stack } from "@phosphor-icons/react/ssr";
import { buttonClass } from "@toumun/ui-web";
import { DataTable, tableParams, type Row } from "@/components/data-table";
import { HelpLink } from "@/components/help-link";
import { Chip, PageHeader, Thumb } from "@/components/ui";
import {
  CollectionArchiveButton,
  CollectionHomepageButton,
} from "@/components/website/collection-actions";
import { collectionState, homepageState } from "@/components/website/collection-state";
import { agoInline } from "@/components/website/when";
import { routeHeader, routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: routeTitle("websiteCollections") };

export default async function CollectionsPage({ searchParams }: PageProps<"/website/collections">) {
  await requirePermission("marketing.manage");
  const params = tableParams(await searchParams);
  const archived = params.archived === "1";
  const q = params.q?.trim().slice(0, 80) || undefined;
  const items = await (await userApi()).admin.collections({ archived, q });

  const rows: Row[] = items.map((c) => {
    const st = collectionState(c);
    const home = homepageState(c.onHomepage);
    return {
      id: c.id,
      href: `/website/collections/${c.id}`,
      label: c.title,
      cells: {
        title: (
          <span className="flex min-w-0 flex-col">
            <span className="font-medium break-words text-ink">{c.title}</span>
            {c.description ? (
              <span className="line-clamp-1 text-caption text-ink-3">{c.description}</span>
            ) : null}
          </span>
        ),
        products: (
          <span className="flex items-center gap-2">
            <span className="flex -space-x-2" aria-hidden="true">
              {c.preview.slice(0, 4).map((p) => (
                <Thumb key={p.id} imageKey={p.imageKey} size={32} className="ring-2 ring-surface" />
              ))}
            </span>
            <span className="num text-body-sm text-ink-2">
              {ta("admin.collections.productCount", { count: c.productCount })}
            </span>
          </span>
        ),
        status: <Chip tone={st.tone}>{st.label}</Chip>,
        homepage: <Chip tone={home.tone}>{home.label}</Chip>,
        updated: <span className="text-ink-2">{agoInline(c.updatedAt)}</span>,
        actions: (
          <span className="flex flex-wrap justify-end gap-1">
            <CollectionHomepageButton c={c} />
            <CollectionArchiveButton c={c} />
          </span>
        ),
      },
    };
  });

  return (
    <>
      <PageHeader
        {...routeHeader("websiteCollections")}
        meta={<HelpLink article="collections" topic={routeTitle("websiteCollections")} />}
        actions={
          <Link href="/website/collections/new" className={buttonClass()}>
            <Plus size={18} weight="bold" aria-hidden />
            {ta("admin.collections.new")}
          </Link>
        }
      />
      <div className="min-w-0 rounded-md border border-line bg-surface">
        <DataTable
          id="website-collections"
          caption={routeTitle("websiteCollections")}
          path="/website/collections"
          params={params}
          views={false}
          search={{ placeholder: ta("admin.collections.search") }}
          filters={[{ type: "toggle", key: "archived", label: ta("admin.website.showArchived") }]}
          columns={[
            { key: "title", header: ta("admin.collections.colTitle"), primary: true },
            { key: "products", header: ta("admin.collections.colProducts") },
            { key: "status", header: ta("admin.collections.colStatus") },
            { key: "homepage", header: ta("admin.collections.colHomepage") },
            { key: "updated", header: ta("admin.collections.colUpdated"), hidden: true },
            {
              key: "actions",
              header: ta("admin.common.actions"),
              srOnlyHeader: true,
              card: "full",
              hideable: false,
              align: "right",
            },
          ]}
          rows={rows}
          empty={
            archived
              ? {
                  title: ta("admin.collections.emptyArchived"),
                  body: ta("admin.collections.emptyArchivedBody"),
                }
              : {
                  title: ta("admin.collections.empty"),
                  body: ta("admin.collections.emptyBody"),
                  icon: <Stack size={40} aria-hidden />,
                  action: (
                    <Link
                      href="/website/collections/new"
                      className={buttonClass({ variant: "secondary" })}
                    >
                      {ta("admin.collections.new")}
                    </Link>
                  ),
                }
          }
        />
      </div>
    </>
  );
}
