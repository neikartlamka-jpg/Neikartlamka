import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ArrowRight } from "@phosphor-icons/react/ssr";
import { ORPCError } from "@toumun/api-client";
import { HelpLink } from "@/components/help-link";
import { Chip, PageHeader, Panel } from "@/components/ui";
import {
  CollectionArchiveButton,
  CollectionHomepageButton,
} from "@/components/website/collection-actions";
import { CollectionForm } from "@/components/website/collection-form";
import { collectionState, homepageState } from "@/components/website/collection-state";
import { WebsiteHistory } from "@/components/website/history";
import { agoInline } from "@/components/website/when";
import { routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const load = cache(async (id: string) => {
  if (!UUID.test(id)) return null;
  try {
    return await (await userApi()).admin.collection({ id });
  } catch (e) {
    if (e instanceof ORPCError && (e.status === 404 || e.status === 400)) return null;
    throw e;
  }
});

export async function generateMetadata({
  params,
}: PageProps<"/website/collections/[id]">): Promise<Metadata> {
  const c = await load((await params).id).catch(() => null);
  return { title: c?.title ?? routeTitle("websiteCollections") };
}

export default async function CollectionPage({ params }: PageProps<"/website/collections/[id]">) {
  await requirePermission("marketing.manage");
  const c = await load((await params).id);
  if (!c) notFound();
  const st = collectionState(c);
  const home = homepageState(c.onHomepage);
  return (
    <>
      <PageHeader
        title={c.title}
        description={ta("admin.collections.editDesc", { when: agoInline(c.updatedAt) })}
        crumbs={[{ label: routeTitle("websiteCollections"), href: "/website/collections" }]}
        meta={
          <>
            <Chip tone={st.tone}>{st.label}</Chip>
            <HelpLink article="collections" topic={routeTitle("websiteCollections")} />
          </>
        }
        actions={<CollectionArchiveButton c={c} variant="button" />}
      />
      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_20rem] xl:items-start">
        <CollectionForm key={c.updatedAt} collection={c} />
        <aside
          className="flex min-w-0 flex-col gap-4"
          aria-label={ta("admin.collections.asideLabel")}
        >
          <Panel title={ta("admin.collections.homepageSection")}>
            <div className="flex flex-col gap-3">
              <div>
                <Chip tone={home.tone}>{home.label}</Chip>
              </div>
              <p className="text-body-sm text-ink-2">
                {c.archivedAt
                  ? ta("admin.collections.homepageArchived")
                  : c.onHomepage === "no"
                    ? ta("admin.collections.homepageNo")
                    : ta("admin.collections.homepageYes")}
              </p>
              <CollectionHomepageButton c={c} variant="button" />
              <Link
                href="/website/homepage"
                className="inline-flex min-h-11 items-center gap-1.5 text-body-sm font-medium text-navy hover:underline"
              >
                {ta("admin.collections.openHomepage")}
                <ArrowRight size={14} aria-hidden />
              </Link>
            </div>
          </Panel>
          <Panel title={ta("admin.website.history")}>
            <WebsiteHistory items={c.history} />
          </Panel>
        </aside>
      </div>
    </>
  );
}
