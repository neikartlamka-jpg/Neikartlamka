import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { HelpLink } from "@/components/help-link";
import { OfferForm } from "@/components/marketing/offer-form";
import { PageHeader } from "@/components/ui";
import { routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.offers.create") };

export default async function NewOfferPage() {
  await requirePermission("marketing.manage");
  const lookups = await (await userApi()).admin.marketingLookups({});
  return (
    <div className="max-w-5xl mx-auto">
      <PageHeader
        title={ta("admin.offers.create")}
        description={ta("admin.offers.form.newDesc")}
        crumbs={[{ label: routeTitle("offers"), href: "/marketing/offers" }]}
        meta={<HelpLink article="special-offers" topic={routeTitle("offers")} />}
      />
      <OfferForm lookups={lookups} />
    </div>
  );
}
