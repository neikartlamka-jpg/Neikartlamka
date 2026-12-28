import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { CareDetailPage } from "@/components/care-pages";

export const metadata: Metadata = { title: ta("admin.care.detail.disputeMeta") };

export default async function DisputePage({ params }: PageProps<"/support/disputes/[id]">) {
  const { id } = await params;
  return <CareDetailPage kind="dispute" id={id} />;
}
