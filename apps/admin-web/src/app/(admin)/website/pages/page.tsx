import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { ArrowSquareOut, FileText } from "@phosphor-icons/react/ssr";
import { DataTable, tableParams, type Row } from "@/components/data-table";
import { HelpLink } from "@/components/help-link";
import { Chip, PageHeader } from "@/components/ui";
import { ago, date } from "@/lib/format";
import { routeHeader, routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: routeTitle("pages") };

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
const siteUrl = (href: string) => (href.startsWith("/") ? `${SITE}${href}` : href);

export default async function PagesPage({ searchParams }: PageProps<"/website/pages">) {
  await requirePermission("marketing.manage");
  const params = tableParams(await searchParams);
  const pages = await (await userApi()).admin.pages({});

  const rows: Row[] = pages.map((p) => ({
    id: p.id,
    href: `/website/pages/${p.id}`,
    label: p.title,
    tone: p.inForce ? undefined : "warning",
    cells: {
      page: (
        <span className="flex min-w-0 flex-col">
          <span className="font-medium break-words text-ink">{p.title}</span>
          <span className="font-mono text-caption break-all text-ink-3">{p.href}</span>
        </span>
      ),
      status: (
        <span className="inline-flex flex-wrap gap-1.5">
          {p.inForce ? (
            <Chip tone="success">{ta("admin.pages.inForce")}</Chip>
          ) : (
            <Chip tone="warning">{ta("admin.pages.notInForce")}</Chip>
          )}
          {p.hasDraft ? <Chip tone="info">{ta("admin.pages.unpublished")}</Chip> : null}
        </span>
      ),
      version: (
        <span className="num">{ta("admin.pages.versionShort", { version: p.version })}</span>
      ),
      published: p.publishedAt ? (
        <time dateTime={p.publishedAt} className="num">
          {date(p.publishedAt)}
        </time>
      ) : (
        <span className="text-ink-3">{ta("admin.pages.neverPublished")}</span>
      ),
      draft:
        p.hasDraft && p.draftUpdatedAt ? (
          <span className="text-ink-2">{ago(p.draftUpdatedAt)}</span>
        ) : (
          <span className="text-ink-3">—</span>
        ),
      versions: <span className="num">{p.versions}</span>,
      open: (
        <a
          href={siteUrl(p.href)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-11 items-center gap-1.5 rounded-sm px-2 text-body-sm font-medium whitespace-nowrap text-navy hover:bg-navy-subtle"
        >
          <ArrowSquareOut size={16} aria-hidden />
          {ta("admin.website.viewOnSite")}
          <span className="sr-only">
            : {p.title} {ta("admin.common.opensInNewTab")}
          </span>
        </a>
      ),
    },
  }));

  const notInForce = pages.filter((p) => !p.inForce);

  return (
    <>
      <PageHeader
        {...routeHeader("pages")}
        meta={<HelpLink article="pages-and-policies" topic={routeTitle("pages")} />}
      />
      {notInForce.length ? (
        <p
          role="note"
          className="mb-4 rounded-md border border-warning/30 bg-warning-subtle px-4 py-3 text-body-sm text-ink"
        >
          {ta("admin.pages.notInForceList", { pages: notInForce.map((p) => p.title).join(", ") })}
        </p>
      ) : null}
      <DataTable
        id="website-pages"
        caption={routeTitle("pages")}
        path="/website/pages"
        params={params}
        views={false}
        columns={[
          { key: "page", header: ta("admin.pages.col.page"), primary: true },
          { key: "status", header: ta("admin.pages.col.status") },
          { key: "version", header: ta("admin.pages.col.version"), numeric: true },
          { key: "published", header: ta("admin.pages.col.published"), numeric: true },
          { key: "draft", header: ta("admin.pages.col.draft"), hidden: true },
          { key: "versions", header: ta("admin.pages.col.versions"), numeric: true, hidden: true },
          {
            key: "open",
            header: ta("admin.website.viewOnSite"),
            srOnlyHeader: true,
            card: "full",
            hideable: false,
            align: "right",
          },
        ]}
        rows={rows}
        empty={{
          icon: <FileText size={40} aria-hidden />,
          title: ta("admin.pages.empty"),
          body: ta("admin.pages.emptyBody"),
        }}
      />
      <p className="mt-3 text-caption text-ink-3">{ta("admin.pages.keptNote")}</p>
    </>
  );
}
