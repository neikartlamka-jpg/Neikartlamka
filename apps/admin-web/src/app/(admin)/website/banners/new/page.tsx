import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { HelpLink } from "@/components/help-link";
import { PageHeader } from "@/components/ui";
import { BannerForm } from "@/components/website/banner-form";
import { routeTitle } from "@/lib/routes";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.banners.newTitle") };

export default async function NewBannerPage() {
  await requirePermission("marketing.manage");
  return (
    <>
      <PageHeader
        title={ta("admin.banners.newTitle")}
        description={ta("admin.banners.newDesc")}
        crumbs={[{ label: routeTitle("banners"), href: "/website/banners" }]}
        meta={<HelpLink article="home-banners" topic={routeTitle("banners")} />}
      />
      <BannerForm />
    </>
  );
}
