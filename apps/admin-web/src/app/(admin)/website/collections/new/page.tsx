import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { HelpLink } from "@/components/help-link";
import { PageHeader } from "@/components/ui";
import { CollectionForm } from "@/components/website/collection-form";
import { routeTitle } from "@/lib/routes";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.collections.newTitle") };

export default async function NewCollectionPage() {
  await requirePermission("marketing.manage");
  return (
    <>
      <PageHeader
        title={ta("admin.collections.newTitle")}
        description={ta("admin.collections.newDesc")}
        crumbs={[{ label: routeTitle("websiteCollections"), href: "/website/collections" }]}
        meta={<HelpLink article="collections" topic={routeTitle("websiteCollections")} />}
      />
      <div className="max-w-4xl">
        <CollectionForm />
      </div>
    </>
  );
}
