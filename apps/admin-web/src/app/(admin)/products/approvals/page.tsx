import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import type { ProductReview } from "@toumun/contracts";
import { ApprovalQueue, type QueueKind } from "@/components/product-review";
import { PageHeader } from "@/components/ui";
import { routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";

export const metadata: Metadata = { title: ta("admin.prod.queue.metaTitle") };

const KINDS = [
  "all",
  "new",
  "change",
  "second_hand",
  "flagged",
] as const satisfies readonly QueueKind[];
const UUID = /^[0-9a-f-]{36}$/;

export default async function ApprovalsPage({ searchParams }: PageProps<"/products/approvals">) {
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  // The dashboard links "Changes to live products" as ?queue=edits.
  const asked = one("kind") ?? (one("queue") === "edits" ? "change" : undefined);
  const kind: QueueKind = KINDS.find((k) => k === asked) ?? "all";
  const q = one("q")?.trim().slice(0, 80) || undefined;
  const page = Math.min(1000, Math.max(1, Number(one("page")) || 1));
  const id = one("id") && UUID.test(one("id")!) ? one("id") : undefined;

  const api = (await userApi()).admin.catalog;
  const [list, review] = await Promise.all([
    api.reviewQueue({ kind, q, page, pageSize: 50 }),
    id ? api.review({ id }).catch((): ProductReview | null => null) : Promise.resolve(null),
  ]);

  return (
    <>
      <PageHeader {...routeHeader("productApprovals")} />
      <ApprovalQueue
        // A new list (filter, search, page or a refresh) resets the client state that depends on it.
        key={`${kind}|${q ?? ""}|${page}`}
        list={list}
        kind={kind}
        q={q}
        page={page}
        initialReview={review}
      />
    </>
  );
}
