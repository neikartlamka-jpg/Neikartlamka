import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ArrowSquareOut } from "@phosphor-icons/react/ssr";
import { ORPCError } from "@toumun/api-client";
import { buttonClass } from "@toumun/ui-web";
import { HelpLink } from "@/components/help-link";
import { Chip, PageHeader } from "@/components/ui";
import { PageEditor } from "@/components/website/page-editor";
import { date } from "@/lib/format";
import { routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

/** A wrong or deleted id: "not found" rather than the error page. */
const missing = (e: unknown) => e instanceof ORPCError && (e.status === 404 || e.status === 400);

const load = cache(async (id: string) => {
  try {
    return await (await userApi()).admin.page({ id });
  } catch (e) {
    if (missing(e)) notFound();
    throw e;
  }
});

export async function generateMetadata({
  params,
}: PageProps<"/website/pages/[id]">): Promise<Metadata> {
  await requirePermission("marketing.manage");
  const { id } = await params;
  const p = await load(id);
  return { title: `${p.title} · ${routeTitle("pages")}` };
}

export default async function PageDetail({ params }: PageProps<"/website/pages/[id]">) {
  await requirePermission("marketing.manage");
  const { id } = await params;
  const p = await load(id);
  const latest = p.versionList.reduce<(typeof p.versionList)[number] | null>(
    (a, v) => (!a || v.version > a.version ? v : a),
    null,
  );

  return (
    <>
      <PageHeader
        crumbs={[{ label: routeTitle("pages"), href: "/website/pages" }]}
        title={p.title}
        meta={
          <>
            {p.inForce ? (
              <Chip tone="success">{ta("admin.pages.inForce")}</Chip>
            ) : (
              <Chip tone="warning">{ta("admin.pages.notInForce")}</Chip>
            )}
            {p.hasDraft ? <Chip tone="info">{ta("admin.pages.unpublished")}</Chip> : null}
            <HelpLink article="pages-and-policies" topic={routeTitle("pages")} />
          </>
        }
        description={
          p.publishedAt
            ? ta("admin.pages.publishedLine", {
                version: p.version,
                date: date(p.publishedAt),
                name: latest?.publishedBy ?? ta("admin.website.someone"),
              })
            : ta("admin.pages.neverPublishedLine")
        }
        actions={
          <a
            href={p.href.startsWith("/") ? `${SITE}${p.href}` : p.href}
            target="_blank"
            rel="noreferrer"
            className={buttonClass({ variant: "ghost" })}
          >
            <ArrowSquareOut size={18} aria-hidden />
            {ta("admin.website.viewOnSite")}
            <span className="sr-only">{ta("admin.common.opensInNewTab")}</span>
          </a>
        }
      />
      <PageEditor page={p} />
    </>
  );
}
