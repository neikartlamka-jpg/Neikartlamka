import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { CareDetailPage } from "@/components/care-pages";

export const metadata: Metadata = { title: ta("admin.care.detail.grievanceMeta") };

export default async function GrievancePage({ params }: PageProps<"/support/grievances/[id]">) {
  const { id } = await params;
  return <CareDetailPage kind="grievance" id={id} />;
}
