import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { CareListPage } from "@/components/care-pages";

export const metadata: Metadata = { title: ta("admin.route.grievances.title") };

export default function GrievancesPage({ searchParams }: PageProps<"/support/grievances">) {
  return <CareListPage kind="grievance" searchParams={searchParams} />;
}
