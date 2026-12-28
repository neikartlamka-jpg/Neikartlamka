import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ArrowSquareOut } from "@phosphor-icons/react/ssr";
import { buttonClass } from "@toumun/ui-web";
import { HelpLink } from "@/components/help-link";
import { Chip, PageHeader } from "@/components/ui";
import { HelpArchiveButton } from "@/components/website/help-actions";
import { HelpForm } from "@/components/website/help-form";
import { date } from "@/lib/format";
import { routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * There is no single-article procedure: the article comes from the list (live and drafts first, then the
 * archived ones), which also brings the category suggestions.
 */
const load = cache(async (id: string) => {
  if (!UUID.test(id)) notFound();
  const api = (await userApi()).admin;
  const live = await api.helpArticles({});
  let article = live.items.find((a) => a.id === id);
  if (!article)
    article = (await api.helpArticles({ state: "archived" })).items.find((a) => a.id === id);
  if (!article) notFound();
  return { article, categories: live.categories };
});

export async function generateMetadata({
  params,
}: PageProps<"/website/help/[id]">): Promise<Metadata> {
  await requirePermission("marketing.manage");
  const { article } = await load((await params).id);
  return { title: `${article.title} · ${routeTitle("help")}` };
}

export default async function HelpArticlePage({ params }: PageProps<"/website/help/[id]">) {
  await requirePermission("marketing.manage");
  const { article: a, categories } = await load((await params).id);
  const state = a.archivedAt ? "archived" : a.isPublished ? "published" : "draft";
  return (
    <>
      <PageHeader
        crumbs={[
          {
            label: routeTitle("help"),
            href: a.audience === "seller" ? "/website/help?audience=seller" : "/website/help",
          },
        ]}
        title={a.title}
        meta={
          <>
            {state === "published" ? (
              <Chip tone="success">{ta("admin.helpArticles.state.published")}</Chip>
            ) : state === "archived" ? (
              <Chip tone="warning">{ta("admin.helpArticles.state.archived")}</Chip>
            ) : (
              <Chip>{ta("admin.helpArticles.state.draft")}</Chip>
            )}
            <HelpLink article="help-articles" topic={routeTitle("help")} />
          </>
        }
        description={
          a.publishedAt && state === "published"
            ? ta("admin.helpArticles.publishedLine", {
                audience: ta(`admin.helpArticles.audience.${a.audience}`),
                date: date(a.publishedAt),
              })
            : ta("admin.helpArticles.draftLine", {
                audience: ta(`admin.helpArticles.audience.${a.audience}`),
              })
        }
        actions={
          <>
            {a.href && state === "published" ? (
              <a
                href={a.href.startsWith("/") ? `${SITE}${a.href}` : a.href}
                target="_blank"
                rel="noreferrer"
                className={buttonClass({ variant: "ghost" })}
              >
                <ArrowSquareOut size={18} aria-hidden />
                {ta("admin.website.viewOnSite")}
                <span className="sr-only">{ta("admin.common.opensInNewTab")}</span>
              </a>
            ) : null}
            <HelpArchiveButton id={a.id} title={a.title} archived={Boolean(a.archivedAt)} />
          </>
        }
      />
      {a.archivedAt ? (
        <p
          role="note"
          className="mb-4 rounded-md border border-warning/30 bg-warning-subtle px-4 py-3 text-body-sm text-ink"
        >
          {ta("admin.helpArticles.archivedNote")}
        </p>
      ) : null}
      <HelpForm
        key={`${a.id}-${a.updatedAt}`}
        article={a}
        audience={a.audience}
        categories={categories}
      />
    </>
  );
}
