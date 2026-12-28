import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { CareListPage } from "@/components/care-pages";

export const metadata: Metadata = { title: ta("admin.route.disputes.title") };

export default function DisputesPage({ searchParams }: PageProps<"/support/disputes">) {
  return <CareListPage kind="dispute" searchParams={searchParams} />;
}
