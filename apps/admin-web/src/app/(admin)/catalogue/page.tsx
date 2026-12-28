import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { AttributeManager } from "@/components/catalogue-attributes";
import { CategoryManager } from "@/components/catalogue-categories";
import { HelpLink } from "@/components/help-link";
import { FilterTabs, PageHeader } from "@/components/ui";
import { routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";

export const metadata: Metadata = { title: ta("admin.route.catalogue.title") };

/** Categories & attributes (phase2plan.md 4.3): the category tree, and the product details categories ask for. */
export default async function CataloguePage({ searchParams }: PageProps<"/catalogue">) {
  const sp = await searchParams;
  const tab = sp.tab === "attributes" ? "attributes" : "categories";
  const api = await userApi();
  const [categories, attributes] = await Promise.all([
    api.admin.catalog.categories({}),
    api.admin.catalog.attributes({}),
  ]);

  return (
    <>
      <PageHeader
        {...routeHeader("catalogue")}
        meta={<HelpLink article="categories" topic={ta("admin.route.catalogue.title")} />}
      />
      <div className="mb-4">
        <FilterTabs
          label={ta("admin.cat.tabs")}
          tabs={[
            {
              href: "/catalogue",
              label: ta("admin.cat.tab.categories"),
              count: categories.length,
              current: tab === "categories",
            },
            {
              href: "/catalogue?tab=attributes",
              label: ta("admin.cat.tab.attributes"),
              count: attributes.length,
              current: tab === "attributes",
            },
          ]}
        />
      </div>
      {tab === "categories" ? (
        <CategoryManager initial={categories} attributes={attributes} />
      ) : (
        <AttributeManager initial={attributes} />
      )}
    </>
  );
}
