/**
 * The grievance and dispute screens (phase2plan.md 4.5) share one list and one detail layout; only the words,
 * the export and a few actions differ. Server components: pages fetch nothing themselves.
 */
import { ta } from "@toumun/i18n/admin";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Headset, LockSimple, Storefront, User } from "@phosphor-icons/react/ssr";
import { TICKET_STATUSES, type AdminDisputeDetail, type TicketStatus } from "@toumun/contracts";
import { cn } from "@toumun/ui-web";
import {
  AcknowledgeButton,
  CareReplyForm,
  CloseButton,
  EscalateButton,
  OpenDisputeButton,
  ReopenButton,
  ResolveButton,
  TakeButton,
} from "./care-actions";
import { DataTable, tableParams, type Row } from "./data-table";
import { DetailLayout, DetailSection } from "./detail-layout";
import { HelpLink } from "./help-link";
import { MediaFrame } from "./media-frame";
import { SlaChip } from "./sla-chip";
import { StatusTimeline } from "./status-timeline";
import { TICKET_LABEL, TicketChip } from "./support";
import { Chip, Facts, FilterTabs, PageHeader, PaymentChip, withParams } from "./ui";
import { withBase } from "@/lib/base-path";
import { ago, date, dateTime, money } from "@/lib/format";
import { routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

type Kind = "grievance" | "dispute";
const SLA = ["all", "due_soon", "overdue", "escalated"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const base = (k: Kind) => (k === "grievance" ? "/support/grievances" : "/support/disputes");

export async function CareListPage({ kind, searchParams }: { kind: Kind; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermission("care.manage");
  const params = tableParams(await searchParams);
  const status = TICKET_STATUSES.find((s) => s === params.status) as TicketStatus | undefined;
  const sla = SLA.find((s) => s === params.sla) ?? "all";
  const r = await (await userApi()).admin.care.list({ kind, status, sla, q: params.q?.slice(0, 80) || undefined });
  const total = TICKET_STATUSES.reduce((a, s) => a + r.counts[s], 0);
  const path = base(kind);
  const tabBase = { ...params, status: undefined, page: undefined };
  const route = kind === "grievance" ? "grievances" : "disputes";

  const rows: Row[] = r.items.map((t) => ({
    id: t.id,
    href: `${path}/${t.id}`,
    label: `${t.ticketNo} ${t.subject}`,
    tone: t.minutesLeft !== null && t.minutesLeft < 0 ? "danger" : t.escalatedAt && t.clock ? "warning" : undefined,
    cells: {
      ticket: (
        <span className="block min-w-0">
          <Link href={`${path}/${t.id}`} className="block truncate font-medium text-ink hover:text-navy hover:underline">
            {t.subject}
          </Link>
          <span className="num block text-caption text-ink-3">
            {t.ticketNo} · {dateTime(t.createdAt)}
          </span>
        </span>
      ),
      customer: t.customer ? (
        <span className="block min-w-0">
          <span className="block truncate">{t.customer.name}</span>
          <span className="num block text-caption text-ink-3">{t.customer.phoneMasked ?? "—"}</span>
        </span>
      ) : (
        "—"
      ),
      order: t.order ? (
        <span className="block min-w-0">
          <span className="num block">{t.order.subOrderNo}</span>
          <span className="block truncate text-caption text-ink-3">{t.order.storeName}</span>
        </span>
      ) : (
        <span className="text-ink-3">—</span>
      ),
      deadline: t.clock ? (
        <SlaChip clock={t.clock} dueAt={t.clock === "ack" ? t.acknowledgeBy : t.resolveBy} minutesLeft={t.minutesLeft} />
      ) : (
        <span className="text-caption text-ink-3">{t.resolvedAt ? ta("admin.care.doneOn", { date: date(t.resolvedAt) }) : "—"}</span>
      ),
      status: (
        <span className="flex flex-wrap gap-1">
          <TicketChip status={t.status} />
          {t.escalatedAt ? <Chip tone="danger">{ta("admin.care.escalatedChip")}</Chip> : null}
        </span>
      ),
      assignee: t.assignee ?? <span className="text-ink-3">{ta("admin.care.unassigned")}</span>,
      updated: t.lastMessageAt ? ago(t.lastMessageAt) : ago(t.createdAt),
    },
  }));

  return (
    <>
      <PageHeader
        {...routeHeader(route)}
        meta={
          <>
            {r.overdue ? <Chip tone="danger">{ta("admin.care.overdueCount", { count: r.overdue })}</Chip> : null}
            {r.dueSoon ? <Chip tone="warning">{ta("admin.care.dueSoonCount", { count: r.dueSoon })}</Chip> : null}
            <HelpLink article={kind === "grievance" ? "grievances" : "disputes"} topic={ta(`admin.route.${route}.title`)} />
          </>
        }
        actions={kind === "dispute" ? <OpenDisputeButton /> : undefined}
      />
      <p className="mb-4 max-w-3xl text-body-sm text-ink-2">{ta(kind === "grievance" ? "admin.care.grievanceRule" : "admin.care.disputeRule")}</p>
      <DataTable
        id={route}
        caption={ta(`admin.route.${route}.title`)}
        path={path}
        params={params}
        tabs={
          <FilterTabs
            label={ta("admin.support.statusFilter")}
            tabs={[undefined, ...TICKET_STATUSES].map((s) => ({
              href: withParams(path, tabBase, { status: s }),
              label: s ? TICKET_LABEL[s] : ta("admin.orders.quick.all"),
              count: s ? r.counts[s] : total,
              current: status === s,
              urgent: s === "open",
            }))}
          />
        }
        search={{ placeholder: ta("admin.care.search") }}
        filters={[
          {
            type: "select",
            key: "sla",
            label: ta("admin.care.deadline"),
            options: [
              { value: "due_soon", label: ta("admin.care.sla.dueSoon") },
              { value: "overdue", label: ta("admin.care.sla.overdue") },
              { value: "escalated", label: ta("admin.care.sla.escalated") },
            ],
          },
        ]}
        columns={[
          { key: "ticket", header: ta("admin.care.col.ticket"), primary: true, width: "30%" },
          { key: "customer", header: ta("admin.orders.col.customer") },
          { key: "order", header: ta("admin.orders.col.order"), hidden: kind === "grievance" },
          { key: "deadline", header: ta("admin.care.deadline") },
          { key: "status", header: ta("admin.orders.col.status") },
          { key: "assignee", header: ta("admin.care.col.assignee"), hidden: true },
          { key: "updated", header: ta("admin.care.col.updated"), numeric: true },
        ]}
        rows={rows}
        exportKind={kind === "grievance" ? "grievances" : "disputes"}
        empty={{
          title: ta(kind === "grievance" ? "admin.care.emptyGrievances" : "admin.care.emptyDisputes"),
          body: ta(kind === "grievance" ? "admin.care.emptyGrievancesBody" : "admin.care.emptyDisputesBody"),
        }}
      />
    </>
  );
}

const ROLE_ICON = { customer: User, seller: Storefront, staff: Headset, system: Headset } as const;

function Thread({ t }: { t: AdminDisputeDetail }) {
  if (!t.messages.length) return <p className="text-body-sm text-ink-3">{ta("admin.support.detail.noMessages")}</p>;
  return (
    <ol className="flex flex-col gap-4">
      {t.messages.map((m) => {
        const Icon = m.isInternal ? LockSimple : ROLE_ICON[m.authorRole];
        const staff = m.authorRole === "staff" || m.authorRole === "system";
        return (
          <li key={m.id} className={cn("flex min-w-0 gap-3", staff && !m.isInternal && "sm:flex-row-reverse")}>
            <span
              aria-hidden
              className={cn(
                "flex size-9 shrink-0 items-center justify-center rounded-full",
                m.isInternal ? "bg-warning-subtle text-warning" : m.authorRole === "seller" ? "bg-info-subtle text-info" : staff ? "bg-navy-subtle text-navy" : "bg-sunken text-ink-2",
              )}
            >
              <Icon size={18} />
            </span>
            <div
              className={cn(
                "min-w-0 max-w-[min(100%,40rem)] flex-1 rounded-md border px-3.5 py-2.5",
                m.isInternal ? "border-warning/40 bg-warning-subtle/40" : staff ? "border-navy/15 bg-navy-subtle/40" : "border-line bg-surface",
              )}
            >
              <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-caption text-ink-3">
                <span className="font-semibold text-ink">{m.author}</span>
                <span>{m.isInternal ? ta("admin.care.role.internal") : ta(`admin.care.role.${m.authorRole}`)}</span>
                <time dateTime={m.createdAt}>{dateTime(m.createdAt)}</time>
              </p>
              <p className="mt-1 text-body-sm break-words whitespace-pre-line text-ink">{m.body}</p>
              {m.photos.length ? (
                <ul className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4" aria-label={ta("admin.care.evidence")}>
                  {m.photos.map((p, i) => (
                    <li key={p.id} className="min-w-0">
                      <MediaFrame src={withBase(p.url)} unoptimized alt={ta("admin.care.photoAlt", { n: i + 1 })} ratio="1/1" zoomable />
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export async function CareDetailPage({ kind, id }: { kind: Kind; id: string }) {
  if (!UUID.test(id)) notFound();
  await requirePermission("care.manage");
  const t = await (await userApi()).admin.care.detail({ id }).catch(() => null);
  if (!t || t.kind !== kind) notFound();
  const route = kind === "grievance" ? "grievances" : "disputes";
  const open = t.status === "open" || t.status === "acknowledged";
  const orderHref = t.order ? `/orders/${t.order.id}` : null;

  const primary =
    t.status === "open" ? (
      <AcknowledgeButton id={t.id} />
    ) : t.status === "acknowledged" ? (
      <ResolveButton id={t.id} dispute={kind === "dispute"} orderHref={orderHref} />
    ) : undefined;

  return (
    <DetailLayout
      crumbs={[
        { label: ta(`admin.route.${route}.title`), href: base(kind) },
        { label: t.ticketNo },
      ]}
      title={t.subject}
      meta={
        <>
          <TicketChip status={t.status} />
          {t.escalatedAt ? <Chip tone="danger">{ta("admin.care.escalatedChip")}</Chip> : null}
          <SlaChip clock={t.clock} dueAt={t.clock === "ack" ? t.acknowledgeBy : t.resolveBy} minutesLeft={t.minutesLeft} />
        </>
      }
      help={<HelpLink article={route} topic={ta(`admin.route.${route}.title`)} />}
      description={ta("admin.care.detail.description", {
        no: t.ticketNo,
        opened: dateTime(t.createdAt),
        source: ta(`admin.care.source.${(["app", "report_problem", "email", "staff"].includes(t.source) ? t.source : "app") as "app"}`),
      })}
      primaryAction={primary}
      actions={
        open ? (
          <>
            {t.status === "open" ? <ResolveButton id={t.id} dispute={kind === "dispute"} orderHref={orderHref} primary={false} /> : null}
            {!t.escalatedAt ? <EscalateButton id={t.id} /> : null}
            {!t.assignee ? <TakeButton id={t.id} /> : null}
            <CloseButton id={t.id} />
          </>
        ) : (
          <>
            {t.status === "resolved" ? <CloseButton id={t.id} /> : null}
            <ReopenButton id={t.id} />
          </>
        )
      }
      summary={
        <div className="rounded-md border border-line bg-surface p-4">
          <StatusTimeline
            label={ta("admin.care.detail.progress")}
            steps={[
              { label: ta("admin.care.step.raised"), state: "done", at: t.createdAt },
              {
                label: ta("admin.care.step.acked"),
                state: t.acknowledgedAt ? "done" : t.clock === "ack" && (t.minutesLeft ?? 0) < 0 ? "failed" : "current",
                at: t.acknowledgedAt,
                note: t.acknowledgedAt ? undefined : t.acknowledgeBy ? ta("admin.care.step.by", { date: dateTime(t.acknowledgeBy) }) : undefined,
              },
              ...(t.escalatedAt ? [{ label: ta("admin.care.step.escalated"), state: "done" as const, at: t.escalatedAt }] : []),
              {
                label: ta("admin.care.step.resolved"),
                state: t.resolvedAt ? "done" : t.clock === "resolve" ? ((t.minutesLeft ?? 0) < 0 ? "failed" : "current") : "upcoming",
                at: t.resolvedAt,
                note: t.resolvedAt ? undefined : t.resolveBy ? ta("admin.care.step.by", { date: dateTime(t.resolveBy) }) : undefined,
              },
            ]}
          />
        </div>
      }
      aside={
        <>
          <DetailSection title={ta("admin.care.detail.people")} id="people">
            <Facts
              cols={1}
              items={[
                {
                  label: ta("admin.orders.col.customer"),
                  value: t.customer ? (
                    <Link href={`/customers/${t.customer.id}`} className="font-medium text-navy hover:underline">
                      {t.customer.name}
                    </Link>
                  ) : (
                    ta("admin.support.detail.noAccount")
                  ),
                  hint: t.customer?.phoneMasked ?? undefined,
                },
                ...(t.order
                  ? [
                      {
                        label: ta("admin.orders.col.order"),
                        value: (
                          <Link href={`/orders/${t.order.id}`} className="num font-medium text-navy hover:underline">
                            {t.order.subOrderNo}
                          </Link>
                        ),
                        hint: [t.order.storeName, t.orderTotalPaise !== null ? money(t.orderTotalPaise) : null].filter(Boolean).join(" · "),
                      },
                    ]
                  : []),
                ...(t.seller ? [{ label: ta("admin.care.shop"), value: <Link href={`/sellers/${t.seller.id}`} className="font-medium text-navy hover:underline">{t.seller.name}</Link> }] : []),
                { label: ta("admin.care.col.assignee"), value: t.assignee ?? ta("admin.care.unassigned") },
              ]}
            />
          </DetailSection>
          <DetailSection title={ta("admin.care.detail.deadlines")} id="deadlines">
            <Facts
              cols={1}
              items={[
                { label: ta("admin.support.detail.ackBy"), value: t.acknowledgeBy ? dateTime(t.acknowledgeBy) : "—", hint: t.acknowledgedAt ? ta("admin.care.doneAt", { at: dateTime(t.acknowledgedAt) }) : undefined },
                { label: ta("admin.support.detail.resolveBy"), value: t.resolveBy ? dateTime(t.resolveBy) : "—", hint: t.resolvedAt ? ta("admin.care.doneAt", { at: dateTime(t.resolvedAt) }) : undefined },
                ...(t.escalatedAt ? [{ label: ta("admin.care.step.escalated"), value: dateTime(t.escalatedAt) }] : []),
                ...(t.outcome ? [{ label: ta("admin.care.outcome"), value: t.outcome }] : []),
              ]}
            />
          </DetailSection>
          {kind === "dispute" && t.order ? (
            <DetailSection title={ta("admin.care.detail.money")} id="money">
              {t.refunds.length ? (
                <ul className="mb-3 flex flex-col gap-2">
                  {t.refunds.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-2 text-body-sm">
                      <span className="num">{money(r.amountPaise)}</span>
                      <PaymentChip status={r.status === "processed" ? "refunded" : "pending"} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mb-3 text-body-sm text-ink-3">{ta("admin.care.noRefunds")}</p>
              )}
              <Link href={`/orders/${t.order.id}`} className="inline-flex min-h-11 items-center text-body-sm font-medium text-navy hover:underline">
                {ta("admin.care.refundOnOrder")}
              </Link>
            </DetailSection>
          ) : null}
        </>
      }
      notes={{ entityType: "ticket", entityId: t.id }}
      history={t.history}
    >
      <DetailSection title={ta("admin.support.detail.conversation", { count: t.messages.filter((m) => !m.isInternal).length })} id="thread">
        <Thread t={t} />
      </DetailSection>
      <DetailSection title={ta("admin.care.write")} id="write">
        <CareReplyForm id={t.id} dispute={kind === "dispute"} closed={!open} />
      </DetailSection>
    </DetailLayout>
  );
}
