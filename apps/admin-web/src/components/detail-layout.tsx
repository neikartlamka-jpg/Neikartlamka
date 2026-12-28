/**
 * Detail page for any object (order, seller, customer, product, payout…), Stripe-style: summary at the top,
 * actions on the right, sections, internal notes, and the timeline of every change at the bottom.
 * Server component. Two columns from lg (main + a narrower side column), one column below.
 * On phones the actions move to a bar at the bottom: the primary action plus "More actions" in a sheet.
 *
 *   <DetailLayout
 *     crumbs={[{ label: "All sellers", href: "/sellers" }]}
 *     title={s.storeName}
 *     meta={<SellerChip status={s.status} />}
 *     description={`Joined ${date(s.createdAt)} · ${s.area}`}
 *     help={<HelpLink article="seller-approval" topic="approving sellers" />}
 *     primaryAction={<ApproveButton id={s.id} />}
 *     actions={<><RequestChangesButton id={s.id} /><SuspendButton id={s.id} /></>}
 *     summary={<KpiRow>…</KpiRow>}
 *     aside={<DetailSection title="Owner"><Facts items={…} /></DetailSection>}
 *     notes={{ entityType: "seller", entityId: s.id }}
 *     history={s.history}            // AdminAuditEntry[] (or any node)
 *   >
 *     <DetailSection title="Documents" id="docs">…</DetailSection>
 *   </DetailLayout>
 */
import { ta } from "@toumun/i18n/admin";
import type { ReactNode } from "react";
import type { AdminAuditEntry } from "@toumun/contracts";
import { cn } from "@toumun/ui-web";
import type { NoteEntity } from "@/lib/admin-core";
import { ActionsSheet } from "./detail-actions";
import { History } from "./history";
import { Notes } from "./notes";
import { PageHeader, Panel, type Crumb } from "./ui";

export function DetailSection({
  title,
  id,
  action,
  children,
  className,
  flush = false,
}: {
  title?: ReactNode;
  id?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  /** No padding inside (for tables and lists that run edge to edge). */
  flush?: boolean;
}) {
  return (
    <Panel
      title={title}
      id={id}
      action={action}
      className={cn("min-w-0", className)}
      bodyClassName={flush ? "p-0" : undefined}
    >
      {children}
    </Panel>
  );
}

export function DetailLayout({
  title,
  description,
  crumbs,
  meta,
  help,
  primaryAction,
  actions,
  summary,
  aside,
  notes,
  history,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  crumbs?: Crumb[];
  /** Status chips next to the title. */
  meta?: ReactNode;
  /** A HelpLink, shown after the meta. */
  help?: ReactNode;
  /** The one main action (one primary button per screen). */
  primaryAction?: ReactNode;
  /** Other actions (secondary buttons, ConfirmDialogs). */
  actions?: ReactNode;
  /** Under the header: KpiRow, StatusTimeline or a short Facts strip. */
  summary?: ReactNode;
  /** Side column from lg (below: after the main sections). */
  aside?: ReactNode;
  notes?: { entityType: NoteEntity; entityId: string };
  history?: AdminAuditEntry[] | ReactNode;
  children?: ReactNode;
}) {
  const hasActions = Boolean(primaryAction || actions);
  return (
    <div className={cn(hasActions && "max-sm:pb-20")}>
      <PageHeader
        title={title}
        crumbs={crumbs}
        description={description}
        meta={
          meta || help ? (
            <>
              {meta}
              {help}
            </>
          ) : undefined
        }
        actions={
          hasActions ? (
            <div className="flex flex-wrap items-center justify-end gap-2 max-sm:hidden">
              {actions}
              {primaryAction}
            </div>
          ) : undefined
        }
      />
      {summary ? <div className="mb-5 min-w-0">{summary}</div> : null}
      <div
        className={cn(
          "grid min-w-0 gap-5",
          aside ? "lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)] lg:items-start" : "",
        )}
      >
        <div className="flex min-w-0 flex-col gap-5">{children}</div>
        {aside ? (
          <aside className="flex min-w-0 flex-col gap-5 lg:sticky lg:top-20">{aside}</aside>
        ) : null}
      </div>
      {notes || history !== undefined ? (
        <div
          className={cn(
            "mt-5 grid min-w-0 gap-5",
            notes && history !== undefined && "lg:grid-cols-2",
          )}
        >
          {notes ? (
            <DetailSection title={ta("admin.detail.notes")} id="notes">
              <Notes entityType={notes.entityType} entityId={notes.entityId} />
            </DetailSection>
          ) : null}
          {history !== undefined ? (
            <DetailSection
              title={ta("admin.detail.history")}
              id="history"
              action={
                <span className="text-caption text-ink-3">{ta("admin.detail.historyHint")}</span>
              }
            >
              {Array.isArray(history) ? <History items={history as AdminAuditEntry[]} /> : history}
            </DetailSection>
          ) : null}
        </div>
      ) : null}
      {hasActions ? <ActionsSheet primary={primaryAction} more={actions} /> : null}
    </div>
  );
}
