import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import type { SellerReview } from "@toumun/contracts";
import { HelpLink } from "@/components/help-link";
import { SellerApprovals, type QueueStatus } from "@/components/seller-approvals";
import { PageHeader } from "@/components/ui";
import { routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.route.sellerApprovals.title") };

const STATUSES = [
  "kyc_pending",
  "needs_changes",
  "draft",
] as const satisfies readonly QueueStatus[];
const UUID = /^[0-9a-f-]{36}$/i;

export default async function SellerApprovalsPage({
  searchParams,
}: PageProps<"/sellers/approvals">) {
  await requirePermission("sellers.review");
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const status: QueueStatus = STATUSES.find((s) => s === one("status")) ?? "kyc_pending";
  const q = one("q")?.trim().slice(0, 80) || undefined;
  const id = one("id") && UUID.test(one("id")!) ? one("id") : undefined;

  const api = (await userApi()).admin.sellerAdmin;
  const [list, review] = await Promise.all([
    api.queue({ status, q }),
    id ? api.review({ id }).catch((): SellerReview | null => null) : Promise.resolve(null),
  ]);

  return (
    <>
      <PageHeader
        {...routeHeader("sellerApprovals")}
        meta={
          <HelpLink article="seller-approval" topic={ta("admin.route.sellerApprovals.title")} />
        }
      />
      <SellerApprovals
        // A new list (tab, search or a refresh after a decision) resets the client state that depends on it.
        key={`${status}|${q ?? ""}`}
        list={list}
        status={status}
        q={q}
        initialReview={review}
      />
    </>
  );
}
