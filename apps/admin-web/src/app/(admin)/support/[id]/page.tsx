import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Headset, LockSimple, User } from "@phosphor-icons/react/ssr";
import { cn } from "@toumun/ui-web";
import { KindChip, OverdueChip, TicketChip } from "@/components/support";
import { TicketReplyForm, TicketStatusActions } from "@/components/support-actions";
import { OpenDisputeButton } from "@/components/care-actions";
import { Reveal } from "@/components/reveal";
import { Chip, Facts, PageHeader, Panel } from "@/components/ui";
import { dateTime } from "@/lib/format";
import { rich } from "@/lib/rich";
import { userApi } from "@/lib/session";

export const metadata: Metadata = { title: ta("admin.support.detail.metaTitle") };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A deadline with "missed" when it has passed while the ticket still waits on that step. */
const isPast = (iso: string) => new Date(iso).getTime() < Date.now();

function Deadline({ at, pending }: { at: string | null; pending: boolean }) {
  if (!at) return <span className="text-ink-3">—</span>;
  const missed = pending && isPast(at);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className={cn(missed && "font-medium text-danger")}>{dateTime(at)}</span>
      {missed ? (
        <Chip tone="danger">{ta("admin.support.detail.missed")}</Chip>
      ) : !pending ? (
        <Chip tone="success">{ta("admin.support.detail.met")}</Chip>
      ) : null}
    </span>
  );
}

export default async function SupportTicketPage({ params }: PageProps<"/support/[id]">) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const t = await (await userApi()).admin.supportTicket({ id }).catch(() => null);
  if (!t) notFound();
  // Grievances and disputes have their own screens with the SLA clock, escalation and outcome.
  if (t.kind === "grievance") redirect(`/support/grievances/${t.id}`);
  if (t.kind === "dispute") redirect(`/support/disputes/${t.id}`);
  const closed = t.status === "resolved" || t.status === "closed";

  return (
    <>
      <PageHeader
        crumbs={[{ href: "/support", label: ta("admin.nav.support") }, { label: t.ticketNo }]}
        title={t.subject}
        meta={
          <>
            <TicketChip status={t.status} />
            <KindChip kind={t.kind} />
            {t.overdue ? <OverdueChip /> : null}
          </>
        }
        description={
          <>
            {rich(
              ta("admin.support.detail.description", {
                opened: dateTime(t.createdAt),
                name: t.customer?.name || ta("admin.signin.aCustomer"),
                updated: dateTime(t.updatedAt),
              }),
              { ticketNo: <span className="num">{t.ticketNo}</span> },
            )}
          </>
        }
      />
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex flex-col gap-5">
          <Panel
            title={ta("admin.support.detail.conversation", { count: t.messages.length })}
            id="thread"
            bodyClassName="p-0"
          >
            {t.messages.length === 0 ? (
              <p className="px-4 py-6 text-body-sm text-ink-3">
                {ta("admin.support.detail.noMessages")}
              </p>
            ) : (
              <ol className="flex flex-col gap-3 p-4">
                {t.messages.map((m) => {
                  const who = m.isInternal
                    ? ta("admin.support.detail.whoInternal", {
                        author: m.author || ta("admin.support.detail.staff"),
                      })
                    : m.fromSupport
                      ? ta("admin.support.detail.whoSupport", {
                          author: m.author || ta("admin.orders.actor.admin"),
                        })
                      : t.customer?.name || m.author || ta("admin.orders.actor.customer");
                  return (
                    <li
                      key={m.id}
                      className={cn(
                        "flex max-w-[44rem] flex-col gap-1 rounded-md border px-3.5 py-2.5",
                        m.isInternal
                          ? "border-dashed border-warning/40 bg-warning-subtle/50"
                          : m.fromSupport
                            ? "ml-auto border-navy/15 bg-navy-subtle"
                            : "mr-auto border-line bg-sunken/60",
                      )}
                    >
                      <p className="flex flex-wrap items-center gap-1.5 text-caption text-ink-3">
                        {m.isInternal ? (
                          <LockSimple size={12} aria-hidden className="text-warning" />
                        ) : m.fromSupport ? (
                          <Headset size={12} aria-hidden className="text-navy" />
                        ) : (
                          <User size={12} aria-hidden />
                        )}
                        <span className="font-medium text-ink-2">{who}</span>
                        <span aria-hidden>·</span>
                        <time dateTime={m.createdAt}>{dateTime(m.createdAt)}</time>
                      </p>
                      <p className="text-body-sm break-words whitespace-pre-wrap text-ink">
                        {m.body}
                      </p>
                    </li>
                  );
                })}
              </ol>
            )}
            <div className="border-t border-line p-4">
              <TicketReplyForm id={t.id} closed={closed} />
            </div>
          </Panel>
        </div>
        <div className="flex flex-col gap-5">
          <Panel title={ta("admin.orders.col.status")} id="status">
            <div className="flex flex-col gap-4">
              <Facts
                cols={1}
                items={[
                  {
                    label: ta("admin.support.detail.now"),
                    value: <TicketChip status={t.status} />,
                  },
                  {
                    label: ta("admin.support.detail.ackBy"),
                    value: <Deadline at={t.acknowledgeBy} pending={t.status === "open"} />,
                  },
                  {
                    label: ta("admin.support.detail.resolveBy"),
                    value: (
                      <Deadline
                        at={t.resolveBy}
                        pending={t.status === "open" || t.status === "acknowledged"}
                      />
                    ),
                  },
                ]}
              />
              <TicketStatusActions id={t.id} ticketNo={t.ticketNo} status={t.status} />
            </div>
          </Panel>
          <Panel title={ta("admin.orders.col.customer")} id="customer">
            {t.customer ? (
              <Facts
                cols={1}
                items={[
                  {
                    label: ta("admin.orders.customer.name"),
                    value: (
                      <Link
                        href={`/customers/${t.customer.id}`}
                        className="font-medium text-navy hover:underline"
                      >
                        {t.customer.name || ta("admin.orders.actor.customer")}
                      </Link>
                    ),
                  },
                  {
                    label: ta("admin.orders.customer.phone"),
                    value: t.customer.phone ? (
                      <Reveal
                        masked={t.customer.phone}
                        entityType="customer"
                        entityId={t.customer.id}
                        field="phone"
                      />
                    ) : (
                      "—"
                    ),
                  },
                  {
                    label: ta("admin.signin.email"),
                    value: t.customer.email ? (
                      <Reveal
                        masked={t.customer.email}
                        entityType="customer"
                        entityId={t.customer.id}
                        field="email"
                      />
                    ) : (
                      "—"
                    ),
                  },
                ]}
              />
            ) : (
              <p className="text-body-sm text-ink-3">{ta("admin.support.detail.noAccount")}</p>
            )}
          </Panel>
          <Panel title={ta("admin.orders.col.order")} id="order">
            {t.order ? (
              <Facts
                cols={1}
                items={[
                  {
                    label: ta("admin.orders.col.order"),
                    value: (
                      <Link
                        href={`/orders/${t.order.id}`}
                        className="num font-medium text-navy hover:underline"
                      >
                        {t.order.orderNo}
                      </Link>
                    ),
                  },
                  {
                    label: ta("admin.support.detail.shopPart"),
                    value: <span className="num">{t.order.subOrderNo}</span>,
                  },
                ]}
              />
            ) : null}
            {t.order && !closed ? (
              <div className="mt-4 border-t border-line pt-4">
                <p className="mb-2 text-caption text-ink-3">
                  {ta("admin.care.dispute.fromTicketHint")}
                </p>
                <OpenDisputeButton fromTicketId={t.id} initialQuery={t.order.subOrderNo} />
              </div>
            ) : null}
            {t.order ? null : (
              <p className="text-body-sm text-ink-3">{ta("admin.support.detail.noOrder")}</p>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
