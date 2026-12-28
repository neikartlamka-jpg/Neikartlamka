import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { HelpLink } from "@/components/help-link";
import { Chip, PageHeader } from "@/components/ui";
import { BannerArchiveButton } from "@/components/website/banner-archive";
import { BannerForm } from "@/components/website/banner-form";
import { BANNER_STATE } from "@/components/website/banner-state";
import { agoInline } from "@/components/website/when";
import { routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * There is no single-banner procedure: find it in the list (every state, then archived in case the full list
 * leaves archived ones out).
 */
const findBanner = cache(async (id: string) => {
  if (!UUID.test(id)) return null;
  const api = await userApi();
  const all = await api.admin.banners({});
  return (
    all.items.find((b) => b.id === id) ??
    (await api.admin.banners({ state: "archived" })).items.find((b) => b.id === id) ??
    null
  );
});

export async function generateMetadata({
  params,
}: PageProps<"/website/banners/[id]">): Promise<Metadata> {
  const b = await findBanner((await params).id).catch(() => null);
  return { title: b ? b.title : routeTitle("banners") };
}

export default async function EditBannerPage({ params }: PageProps<"/website/banners/[id]">) {
  await requirePermission("marketing.manage");
  const b = await findBanner((await params).id);
  if (!b) notFound();
  const st = BANNER_STATE[b.state];
  return (
    <>
      <PageHeader
        title={b.title}
        description={ta("admin.banners.editDesc", { when: agoInline(b.updatedAt) })}
        crumbs={[{ label: routeTitle("banners"), href: "/website/banners" }]}
        meta={
          <>
            <Chip tone={st.tone}>{st.label}</Chip>
            {b.isSponsored || b.hasLiveAd ? (
              <Chip tone="warning">{ta("admin.banners.sponsoredChip")}</Chip>
            ) : null}
            <HelpLink article="home-banners" topic={routeTitle("banners")} />
          </>
        }
        actions={<BannerArchiveButton id={b.id} title={b.title} archived={Boolean(b.archivedAt)} />}
      />
      <BannerForm key={b.updatedAt} banner={b} />
    </>
  );
}
