import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { HelpLink } from "@/components/help-link";
import { ownStoreCrumbs } from "@/components/own-store/bits";
import { NewProductForm } from "@/components/own-store/product-form";
import { PageHeader } from "@/components/ui";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.ownStore.form.newTitle") };

/** Add an own-store product (the shell's "Add product" quick action lands here). */
export default async function NewOwnProductPage() {
  await requirePermission("catalog.manage");
  const categories = await (await userApi()).admin.ownStore.categories({});
  return (
    <div className="max-w-5xl mx-auto w-full">
      <PageHeader
        title={ta("admin.ownStore.form.newTitle")}
        description={ta("admin.ownStore.form.newDesc")}
        crumbs={ownStoreCrumbs({
          label: ta("admin.ownStore.nav.products"),
          href: "/own-store/products",
        })}
        meta={<HelpLink article="own-store" topic={ta("admin.ownStore.help")} />}
      />
      <NewProductForm categories={categories} />
    </div>
  );
}
