import { AUDIT_ACTION_GROUPS, auditActionLabel, ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { ListMagnifyingGlass } from "@phosphor-icons/react/ssr";
import type { AuditRow } from "@toumun/contracts";
import { DataTable, tableParams, type Row } from "@/components/data-table";
import { VerifyChain } from "@/components/governance/verify-chain";
import { HelpLink } from "@/components/help-link";
import { roleLabel } from "@/components/role-label";
import { PageHeader, Panel } from "@/components/ui";
import { dateTime, titleCase } from "@/lib/format";
import { routeDescription, routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: routeTitle("audit") };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ENTITY_TYPES = [
  "order",
  "refund",
  "return",
  "seller",
  "product",
  "category",
  "user",
  "customer",
  "payout",
  "payout_run",
  "commission_rule",
  "approval",
  "staff_invite",
  "settings",
  "promotion",
  "banner",
  "review",
  "notification_template",
  "export",
  "system_export",
];

/** Where an object lives in the panel, when it has a page. */
function objectHref(type: string, id: string | null): string | null {
  if (!id || !UUID.test(id)) return null;
  if (type === "order") return `/orders/${id}`;
  if (type === "seller") return `/sellers/${id}`;
  if (type === "product") return `/products/${id}`;
  if (type === "customer") return `/customers/${id}`;
  return null;
}

const show = (v: unknown) =>
  v === undefined ? "—" : typeof v === "string" ? v : JSON.stringify(v);

/** Before → after, one line per changed field. Values arrive already masked from the API. */
function Changes({ before, after }: { before: unknown; after: unknown }) {
  const obj = (v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  const b = obj(before);
  const a = obj(after);
  if (before == null && after == null)
    return <span className="text-ink-3">{ta("admin.audit.noChanges")}</span>;
  const keys =
    b || a
      ? [...new Set([...Object.keys(b ?? {}), ...Object.keys(a ?? {})])].filter(
          (k) => JSON.stringify(b?.[k]) !== JSON.stringify(a?.[k]),
        )
      : [];
  return (
    <details className="group min-w-0">
      <summary className="inline-flex min-h-8 cursor-pointer items-center rounded-xs text-body-sm font-medium text-navy hover:underline">
        {ta("admin.audit.showChanges")}
      </summary>
      <div className="mt-2 min-w-0 rounded-sm border border-line bg-sunken/50 p-2.5">
        {b || a ? (
          <dl className="grid gap-2">
            {(keys.length ? keys : Object.keys(a ?? b ?? {})).map((k) => (
              <div key={k} className="min-w-0">
                <dt className="font-mono text-caption text-ink-3">{k}</dt>
                <dd className="grid gap-1 text-caption sm:grid-cols-2">
                  <span className="min-w-0 rounded-xs bg-danger-subtle/60 px-1.5 py-0.5 break-all text-ink">
                    <span className="sr-only">{ta("admin.audit.before")}: </span>
                    {show(b?.[k])}
                  </span>
                  <span className="min-w-0 rounded-xs bg-success-subtle/60 px-1.5 py-0.5 break-all text-ink">
                    <span className="sr-only">{ta("admin.audit.after")}: </span>
                    {show(a?.[k])}
                  </span>
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <div className="grid gap-1 text-caption sm:grid-cols-2">
            <span className="break-all">
              {ta("admin.audit.before")}: {show(before)}
            </span>
            <span className="break-all">
              {ta("admin.audit.after")}: {show(after)}
            </span>
          </div>
        )}
        <p className="mt-2 text-micro text-ink-3">{ta("admin.audit.masked")}</p>
      </div>
    </details>
  );
}

function row(a: AuditRow): Row {
  const href = objectHref(a.entityType, a.entityId);
  const obj = titleCase(a.entityType);
  const objId = a.entityId ? a.entityId.slice(0, 8) : null;
  return {
    id: a.id,
    label: `${auditActionLabel(a.action)} ${dateTime(a.createdAt)}`,
    cells: {
      when: (
        <span className="num whitespace-nowrap">
          {dateTime(a.createdAt)}
          <span className="block text-caption text-ink-3">
            {ta("admin.audit.entry", { seq: a.seq })}
          </span>
        </span>
      ),
      who: (
        <span className="min-w-0">
          <span className="block font-medium break-words">
            {a.actorName ?? ta("admin.audit.system")}
          </span>
          <span className="block text-caption text-ink-3">{roleLabel(a.actorRole.split(","))}</span>
        </span>
      ),
      action: (
        <span className="min-w-0">
          <span className="block break-words text-ink">{auditActionLabel(a.action)}</span>
          {/* The code stays visible (small) for people who search or export by it. */}
          <code className="block font-mono text-caption text-ink-3">
            {a.action.split(/(?<=[._])/).map((part, i) => (
              <span key={i}>
                {part}
                <wbr />
              </span>
            ))}
          </code>
        </span>
      ),
      object: (
        <span className="min-w-0">
          {href ? (
            <Link href={href} className="block font-medium text-navy hover:underline">
              {obj}
            </Link>
          ) : (
            <span className="block">{obj}</span>
          )}
          {objId ? (
            <span className="num font-mono block text-caption text-ink-3">{objId}</span>
          ) : null}
        </span>
      ),
      reason: a.reason ? (
        <span className="break-words text-ink-2">{a.reason}</span>
      ) : (
        <span className="text-ink-3">—</span>
      ),
      ip: <span className="num text-ink-2">{a.ip ?? "—"}</span>,
      changes: <Changes before={a.before} after={a.after} />,
    },
  };
}

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePermission("audit.view");
  const params = tableParams(await searchParams);
  const api = await userApi();
  const actorId = params.actorId && UUID.test(params.actorId) ? params.actorId : undefined;
  const entityType = params.entityType?.slice(0, 60);
  const action = params.action?.slice(0, 80);
  const entityId = params.entityId?.trim().slice(0, 80) || undefined;
  const from = params.from && DAY.test(params.from) ? params.from : undefined;
  const to = params.to && DAY.test(params.to) ? params.to : undefined;
  const cursor = params.cursor && /^\d{1,18}$/.test(params.cursor) ? params.cursor : undefined;
  const [list, people] = await Promise.all([
    api.admin.audit.list({ actorId, entityType, entityId, action, from, to, cursor }),
    api.admin.staff.directory({}).catch(() => []),
  ]);

  return (
    <>
      <PageHeader
        title={routeTitle("audit")}
        description={routeDescription("audit")}
        meta={<HelpLink article="audit-log" topic={routeTitle("audit")} />}
      />
      <Panel className="mb-5" bodyClassName="p-4">
        <VerifyChain />
      </Panel>
      <DataTable
        id="audit"
        caption={ta("admin.audit.caption")}
        path="/audit"
        params={params}
        views={false}
        search={{ placeholder: ta("admin.audit.search"), param: "entityId" }}
        filters={[
          {
            type: "select",
            key: "actorId",
            label: ta("admin.audit.who"),
            options: people.map((p) => ({ value: p.id, label: p.name })),
          },
          {
            type: "select",
            key: "entityType",
            label: ta("admin.audit.object"),
            options: ENTITY_TYPES.map((t) => ({ value: t, label: titleCase(t) })),
          },
          {
            type: "select",
            key: "action",
            label: ta("admin.audit.action"),
            options: AUDIT_ACTION_GROUPS.map((g) => ({ value: g.value, label: g.label })),
          },
          {
            type: "date-range",
            key: "date",
            label: ta("admin.audit.date"),
            fromKey: "from",
            toKey: "to",
          },
        ]}
        columns={[
          { key: "when", header: ta("admin.audit.col.when"), width: "11rem" },
          { key: "who", header: ta("admin.audit.col.who") },
          { key: "action", header: ta("admin.audit.col.action"), primary: true },
          { key: "object", header: ta("admin.audit.col.object") },
          { key: "reason", header: ta("admin.audit.col.reason") },
          { key: "ip", header: ta("admin.audit.col.ip"), hidden: true },
          { key: "changes", header: ta("admin.audit.col.changes"), card: "full" },
        ]}
        rows={list.items.map(row)}
        pagination={{ next: list.nextCursor, param: "cursor" }}
        exportKind="audit_log"
        empty={{
          icon: <ListMagnifyingGlass size={40} aria-hidden />,
          title: ta("admin.audit.empty"),
          body: ta("admin.audit.emptyBody"),
        }}
      />
    </>
  );
}
