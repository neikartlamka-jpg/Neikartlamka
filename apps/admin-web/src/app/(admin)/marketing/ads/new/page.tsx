import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { HelpLink } from "@/components/help-link";
import { AdForm } from "@/components/marketing/ad-form";
import { PageHeader } from "@/components/ui";
import { routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.ads.create") };

export default async function NewAdPage() {
  await requirePermission("marketing.manage");
  const lookups = await (await userApi()).admin.marketingLookups({});
  return (
    <div className="max-w-5xl mx-auto">
      <PageHeader
        title={ta("admin.ads.create")}
        description={ta("admin.ads.form.newDesc")}
        crumbs={[{ label: routeTitle("ads"), href: "/marketing/ads" }]}
        meta={<HelpLink article="advertisements" topic={routeTitle("ads")} />}
      />
      <AdForm lookups={lookups} />
    </div>
  );
}
