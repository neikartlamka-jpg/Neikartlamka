import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Clock, MagnifyingGlass, SealCheck } from "@phosphor-icons/react/ssr";
import { ORPCError } from "@toumun/api-client";
import type { SellerCaseDetail, SellerCaseMessage } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";
import { cn } from "@toumun/ui-web";
import { formatDate, formatDateTime } from "@toumun/utils/date";
import { DisputeReply, PhotoStrip } from "@/components/dispute-client";
import { HowItWorks } from "@/components/dispute-parts";
import { Chip, PageHeader, Panel } from "@/components/hub";
import { caseStatus, deadline, KIND_LABEL } from "@/lib/disputes";
import { requireShop, userApi } from "@/lib/session";

export const metadata: Metadata = { title: ts("seller.disputes.title") };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function author(m: SellerCaseMessage, isDispute: boolean): string {
  if (m.mine) return ts("seller.disputes.author.you");
  if (m.authorRole === "seller") return m.authorName ?? ts("seller.disputes.author.recorded");
  if (m.authorRole === "customer")
    return isDispute ? ts("seller.disputes.author.customer") : ts("seller.disputes.author.you");
  if (m.authorRole === "system") return ts("seller.disputes.author.system");
  return ts("seller.disputes.author.support");
}

export default async function DisputePage({ params }: PageProps<"/disputes/[id]">) {
  await requireShop();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  let c: SellerCaseDetail;
  try {
    c = await (await userApi()).seller.disputes.detail({ id });
  } catch (e) {
    if (e instanceof ORPCError && (e.status === 404 || e.status === 403)) notFound();
    throw e;
  }
  const isDispute = c.kind === "dispute";
  const [label, tone] = caseStatus(c.kind, c.status);
  const due = deadline(c);

  return (
    <div>
      <PageHeader
        crumbs={[
          {
            href: c.kind === "dispute" ? "/disputes" : "/disputes?tab=mine",
            label: ts("seller.disputes.back"),
          },
        ]}
        title={c.subject}
        description={
          <span className="flex flex-wrap gap-x-3 gap-y-1">
            <span className="font-mono">{c.ticketNo}</span>
            <span>{KIND_LABEL[c.kind]}</span>
            <span>{ts("seller.disputes.openedOn", { date: formatDate(c.createdAt) })}</span>
          </span>
        }
        className="[&_h1]:break-words"
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[auto_1fr] lg:items-start">
        {/* Phones: details (with the deadline) first, then the thread, then how it works. */}
        <Panel
          title={ts("seller.disputes.detailsLabel")}
          id="details"
          bodyClassName="p-4"
          className="lg:col-start-2 lg:row-start-1"
        >
          <dl className="flex flex-col gap-3 text-body-sm">
            <div>
              <dt className="text-caption text-ink-3">{ts("seller.disputes.statusLabel")}</dt>
              <dd className="mt-1 flex flex-wrap gap-2">
                <Chip tone={tone}>{label}</Chip>
                {c.needsReply ? (
                  <Chip tone="navy">{ts("seller.disputes.needsReply")}</Chip>
                ) : isDispute && c.clock ? (
                  <Chip tone="neutral">{ts("seller.disputes.waitingOnNeikart")}</Chip>
                ) : null}
              </dd>
            </div>
            {due && c.dueAt ? (
              <div>
                <dt className="text-caption text-ink-3">{ts("seller.disputes.deadlineLabel")}</dt>
                <dd
                  className={cn(
                    "mt-1 flex items-start gap-1.5 font-medium",
                    due.late ? "text-danger" : due.soon ? "text-warning" : "text-ink",
                  )}
                >
                  <Clock size={16} aria-hidden className="mt-0.5 shrink-0" />
                  <span>
                    {due.text}
                    <span className="font-normal block text-caption text-ink-3">
                      {formatDateTime(c.dueAt)}
                    </span>
                  </span>
                </dd>
              </div>
            ) : null}
            {c.order ? (
              <div>
                <dt className="text-caption text-ink-3">{ts("seller.disputes.orderLabel")}</dt>
                <dd className="mt-1 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-ink">{c.order.subOrderNo}</span>
                  <Link
                    href={`/search?q=${encodeURIComponent(c.order.subOrderNo)}`}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xs px-2 text-caption font-medium text-navy hover:bg-navy-subtle"
                  >
                    <MagnifyingGlass size={14} aria-hidden /> {ts("seller.disputes.openOrder")}
                  </Link>
                </dd>
              </div>
            ) : null}
            {c.outcome ? (
              <div>
                <dt className="text-caption text-ink-3">{ts("seller.disputes.outcomeLabel")}</dt>
                <dd className="mt-1 flex items-start gap-1.5 break-words text-ink">
                  <SealCheck size={16} aria-hidden className="mt-0.5 shrink-0 text-success" />
                  <span className="min-w-0">{c.outcome}</span>
                </dd>
              </div>
            ) : null}
          </dl>
        </Panel>
        <div className="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          <Panel title={ts("seller.disputes.threadLabel")} id="thread" bodyClassName="p-0">
            <ol className="divide-y divide-line">
              {c.messages.map((m) => (
                <li
                  key={m.id}
                  className={cn(
                    "relative px-4 py-4",
                    m.authorRole === "seller" &&
                      "bg-navy-subtle/40 before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-navy before:content-['']",
                  )}
                >
                  <article aria-label={`${author(m, isDispute)}, ${formatDateTime(m.createdAt)}`}>
                    <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                      <p className="text-body-sm font-semibold text-ink">{author(m, isDispute)}</p>
                      <time dateTime={m.createdAt} className="text-caption text-ink-3 tabular-nums">
                        {formatDateTime(m.createdAt)}
                      </time>
                    </header>
                    <p className="mt-1 text-body-sm break-words whitespace-pre-wrap text-ink-2">
                      {m.body}
                    </p>
                    <PhotoStrip
                      ids={m.photos.map((p) => p.id)}
                      label={ts("seller.disputes.photosOn")}
                    />
                  </article>
                </li>
              ))}
            </ol>
          </Panel>

          {c.canReply ? (
            <div className="rounded-sm border border-line bg-surface p-4">
              <DisputeReply id={c.id} isDispute={isDispute} canAttach={c.canAttach} />
            </div>
          ) : (
            <p className="rounded-sm border border-line bg-canvas px-4 py-3 text-body-sm text-ink-2">
              {isDispute ? ts("seller.disputes.decidedNote") : ts("seller.disputes.closedNote")}{" "}
              <Link
                href="/help#write"
                className="font-medium text-navy underline underline-offset-2"
              >
                {ts("seller.disputes.askUs")}
              </Link>
            </p>
          )}
        </div>
        {isDispute ? (
          <div className="min-w-0 lg:col-start-2 lg:row-start-2">
            <HowItWorks />
          </div>
        ) : null}
      </div>
    </div>
  );
}
