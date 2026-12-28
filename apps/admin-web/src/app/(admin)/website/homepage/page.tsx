import type { Metadata } from "next";
import { HelpLink } from "@/components/help-link";
import { PageHeader } from "@/components/ui";
import { HomepageManager } from "@/components/website/homepage-manager";
import { routeHeader, routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: routeTitle("homepage") };

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

export default async function HomepagePage() {
  await requirePermission("marketing.manage");
  const api = await userApi();
  const [homepage, lookups] = await Promise.all([
    api.admin.homepage({}),
    // Only the "Trusted sellers" picker needs the shop list: the page still works without it.
    api.admin.marketingLookups({}).catch(() => null),
  ]);
  return (
    <>
      <PageHeader
        {...routeHeader("homepage")}
        meta={<HelpLink article="homepage-manager" topic={routeTitle("homepage")} />}
      />
      <HomepageManager initial={homepage} stores={lookups?.stores ?? null} siteUrl={SITE} />
    </>
  );
}
