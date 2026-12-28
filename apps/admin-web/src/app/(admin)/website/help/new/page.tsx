import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { HELP_AUDIENCES } from "@toumun/contracts";
import { HelpLink } from "@/components/help-link";
import { PageHeader } from "@/components/ui";
import { HelpForm } from "@/components/website/help-form";
import { routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.helpArticles.newTitle") };

export default async function NewHelpArticle({ searchParams }: PageProps<"/website/help/new">) {
  await requirePermission("marketing.manage");
  const sp = await searchParams;
  const audience = HELP_AUDIENCES.find((a) => a === sp.audience) ?? "customer";
  const { categories } = await (await userApi()).admin.helpArticles({ audience });
  return (
    <>
      <PageHeader
        crumbs={[
          {
            label: routeTitle("help"),
            href: audience === "seller" ? "/website/help?audience=seller" : "/website/help",
          },
        ]}
        title={ta("admin.helpArticles.newTitle")}
        description={ta("admin.helpArticles.newDesc")}
        meta={<HelpLink article="help-articles" topic={routeTitle("help")} />}
      />
      <HelpForm audience={audience} categories={categories} />
    </>
  );
}
