import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import {
  CheckCircle,
  ClockCountdown,
  HourglassMedium,
  Tray,
  UserCircle,
} from "@phosphor-icons/react/ssr";
import type { ApprovalRow, ApprovalStatus } from "@toumun/contracts";
import { cn, type Tone } from "@toumun/ui-web";
import { ApprovalDecision } from "@/components/governance/approval-decision";
import { HelpLink } from "@/components/help-link";
import { KpiRow, KpiTile } from "@/components/kpi";
import { Chip, Empty, FilterTabs, PageHeader, withParams } from "@/components/ui";
import { ago, dateTime, money } from "@/lib/format";
import { can, routeDescription, routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { getStaff } from "@/lib/staff";

export const metadata: Metadata = { title: routeTitle("approvals") };

const HISTORY: ApprovalStatus[] = [
  "executed",
  "approved",
  "rejected",
  "failed",
  "expired",
  "cancelled",
];
const STATUS_TONE: Record<ApprovalStatus, Tone> = {
  pending: "warning",
  approved: "success",
  executed: "success",
  rejected: "danger",
  failed: "danger",
  expired: "neutral",
  cancelled: "neutral",
};

/** Where the object of a request lives in the panel, when it has a page. */
function objectHref(r: ApprovalRow): string | null {
  if (!r.entityId) return null;
  switch (r.entityType) {
    case "order":
      return `/orders/${r.entityId}`;
    case "seller":
      return `/sellers/${r.entityId}`;
    case "product":
      return `/products/${r.entityId}`;
    case "customer":
      return `/customers/${r.entityId}`;
    case "commission_rule":
      return "/commission?status=all";
    default:
      return null;
  }
}

function Card({ r, now }: { r: ApprovalRow; now: number }) {
  const href = objectHref(r);
  const soon = r.status === "pending" && new Date(r.expiresAt).getTime() - now < 86_400_000;
  return (
    <li
      id={`a-${r.id}`}
      className="scroll-mt-24 px-4 py-4 target:bg-navy-subtle/40 target:ring-2 target:ring-navy target:ring-inset sm:px-5"
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone="navy">{r.kindLabel}</Chip>
            {r.status !== "pending" ? (
              <Chip tone={STATUS_TONE[r.status]}>{ta(`admin.approvals.status.${r.status}`)}</Chip>
            ) : null}
            {r.amountPaise != null ? (
              <span className="num text-body font-semibold text-ink">{money(r.amountPaise)}</span>
            ) : null}
          </div>
          <p className="mt-2 text-body font-medium break-words text-ink">{r.summary}</p>
          {r.reason ? (
            <p className="mt-1 text-body-sm break-words text-ink-2">
              <span className="font-medium text-ink">{ta("admin.approvals.why")}: </span>
              {r.reason}
            </p>
          ) : null}
          <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-ink-3">
            <span className="inline-flex items-center gap-1">
              <UserCircle size={14} aria-hidden />
              {ta("admin.approvals.askedBy", {
                name: r.requestedBy.name,
                ago: ago(r.requestedAt, now),
              })}
            </span>
            {r.status === "pending" ? (
              <span
                className={cn("inline-flex items-center gap-1", soon && "font-medium text-warning")}
              >
                <ClockCountdown size={14} aria-hidden />
                {ta("admin.approvals.expiresIn", { when: dateTime(r.expiresAt) })}
              </span>
            ) : null}
          </p>
          {r.status !== "pending" && r.status !== "cancelled" ? (
            <p className="mt-2 text-body-sm text-ink-2">
              {r.decidedBy
                ? ta("admin.approvals.decided", {
                    status: ta(`admin.approvals.status.${r.status}`),
                    name: r.decidedBy.name,
                    when: dateTime(r.decidedAt ?? r.requestedAt),
                  })
                : ta("admin.approvals.decidedNoName", {
                    status: ta(`admin.approvals.status.${r.status}`),
                    when: dateTime(r.decidedAt ?? r.expiresAt),
                  })}
              {r.decisionNote ? (
                <span className="block break-words">
                  {ta("admin.approvals.note", { note: r.decisionNote })}
                </span>
              ) : null}
            </p>
          ) : null}
          {r.error ? (
            <p className="mt-2 rounded-sm bg-danger-subtle px-3 py-2 text-body-sm break-words text-danger">
              {ta("admin.approvals.failed", { error: r.error })}
            </p>
          ) : null}
          {href ? (
            <p className="mt-2 text-body-sm">
              <Link
                href={href}
                className="font-medium text-navy underline-offset-2 hover:underline"
              >
                {ta("admin.approvals.object")}: {r.entityType?.replace(/_/g, " ")}
              </Link>
            </p>
          ) : null}
        </div>
        {r.status === "pending" ? (
          <div className="flex shrink-0 flex-col gap-2 lg:items-end">
            {r.canDecide ? (
              <ApprovalDecision id={r.id} summary={r.summary} />
            ) : (
              <p className="max-w-xs text-body-sm text-ink-2">
                {r.mine ? ta("admin.approvals.mine") : ta("admin.approvals.cantDecide")}
              </p>
            )}
          </div>
        ) : null}
      </div>
    </li>
  );
}

export default async function ApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Every staff member may open it: they see their own requests, deciders see what they can decide (the API filters).
  const staff = await getStaff();
  const sp = await searchParams;
  const tab = sp.tab === "history" ? "history" : "waiting";
  const api = await userApi();
  const waiting = await api.admin.approvals.list({ status: "pending" });
  const history =
    tab === "history"
      ? (await Promise.all(HISTORY.map((status) => api.admin.approvals.list({ status }))))
          .flatMap((r) => r.items)
          .sort((a, b) =>
            (b.decidedAt ?? b.requestedAt).localeCompare(a.decidedAt ?? a.requestedAt),
          )
          .slice(0, 200)
      : [];
  const now = new Date().getTime();
  const items = tab === "waiting" ? waiting.items : history;
  const mine = waiting.items.filter((i) => i.mine).length;
  const soon = waiting.items.filter(
    (i) => new Date(i.expiresAt).getTime() - now < 86_400_000,
  ).length;
  const decider = (
    [
      "approvals.decide",
      "refunds.approve",
      "commission.manage",
      "money.manage",
      "audit.view",
    ] as const
  ).some((p) => can(staff, p));

  return (
    <>
      <PageHeader
        title={routeTitle("approvals")}
        description={routeDescription("approvals")}
        meta={<HelpLink article="approvals" topic={routeTitle("approvals")} />}
      />
      <KpiRow className="mb-5">
        <KpiTile
          label={ta("admin.approvals.kpi.forYou")}
          value={waiting.pendingForMe}
          hint={ta("admin.approvals.kpi.forYouHint")}
          tone={waiting.pendingForMe ? "warning" : "neutral"}
          icon={<Tray size={14} aria-hidden />}
        />
        <KpiTile
          label={ta("admin.approvals.kpi.mine")}
          value={mine}
          hint={ta("admin.approvals.kpi.mineHint")}
          icon={<HourglassMedium size={14} aria-hidden />}
        />
        <KpiTile
          label={ta("admin.approvals.kpi.soon")}
          value={soon}
          hint={ta("admin.approvals.kpi.soonHint")}
          tone={soon ? "warning" : "neutral"}
          icon={<ClockCountdown size={14} aria-hidden />}
        />
      </KpiRow>
      <section
        aria-label={ta("admin.approvals.list")}
        className="rounded-md border border-line bg-surface"
      >
        <div className="px-4 pt-1 sm:px-5">
          <FilterTabs
            label={ta("admin.approvals.tabs")}
            tabs={[
              {
                href: withParams("/approvals", {}, {}),
                label: ta("admin.approvals.tab.waiting"),
                count: waiting.items.length,
                current: tab === "waiting",
                urgent: true,
              },
              {
                href: withParams("/approvals", {}, { tab: "history" }),
                label: ta("admin.approvals.tab.history"),
                current: tab === "history",
              },
            ]}
          />
        </div>
        {!decider && tab === "waiting" && items.length > 0 ? (
          <p className="border-b border-line px-4 py-2.5 text-caption text-ink-3 sm:px-5">
            {ta("admin.approvals.seeOnlyMine")}
          </p>
        ) : null}
        {items.length === 0 ? (
          <Empty
            icon={
              tab === "waiting" ? (
                <CheckCircle size={40} aria-hidden />
              ) : (
                <Tray size={40} aria-hidden />
              )
            }
            title={
              tab === "waiting"
                ? ta("admin.approvals.emptyWaiting")
                : ta("admin.approvals.emptyHistory")
            }
            body={
              tab === "waiting"
                ? ta("admin.approvals.emptyWaitingBody")
                : ta("admin.approvals.emptyHistoryBody")
            }
          />
        ) : (
          <ul className="divide-y divide-line">
            {items.map((r) => (
              <Card key={r.id} r={r} now={now} />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
