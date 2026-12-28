import { auditActionLabel, ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Desktop, Info } from "@phosphor-icons/react/ssr";
import { DetailLayout, DetailSection } from "@/components/detail-layout";
import { ROLE_ORDER } from "@/components/governance/roles";
import {
  Deactivate,
  Reactivate,
  ResetMfa,
  SignOutEverywhere,
  SignOutSession,
  StaffRolesForm,
} from "@/components/governance/staff-member-actions";
import { roleLabel } from "@/components/role-label";
import { Chip, Facts } from "@/components/ui";
import { ago, date, dateTime } from "@/lib/format";
import { routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.staff.detailMeta") };

export default async function StaffMemberPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("staff.manage");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const api = await userApi();
  const [d, list] = await Promise.all([
    api.admin.staff.detail({ id }).catch(() => null),
    api.admin.staff.list({}),
  ]);
  if (!d) notFound();
  const m = d.member;
  const locked = m.owner || m.me;
  const matrix = ROLE_ORDER.map((r) => list.roles.find((x) => x.role === r)).filter(
    (x) => x !== undefined,
  );
  const now = new Date().getTime();

  return (
    <DetailLayout
      crumbs={[{ label: routeTitle("staff"), href: "/staff" }, { label: m.name }]}
      title={m.name}
      meta={
        <>
          {m.status === "active" ? (
            <Chip tone="success">{ta("admin.staff.active")}</Chip>
          ) : (
            <Chip tone="danger">{ta("admin.staff.deactivated")}</Chip>
          )}
          {m.owner ? <Chip tone="navy">{ta("admin.staff.owner")}</Chip> : null}
          {m.me ? <Chip>{ta("admin.staff.you")}</Chip> : null}
        </>
      }
      description={`${roleLabel(m.roles)} · ${ta("admin.staff.memberSince", { date: date(m.createdAt) })}`}
      actions={
        locked ? undefined : (
          <>
            {m.mfaEnabled ? <ResetMfa id={m.id} name={m.name} /> : null}
            {m.status === "active" ? <Deactivate id={m.id} name={m.name} /> : null}
          </>
        )
      }
      primaryAction={
        !locked && m.status === "deactivated" ? <Reactivate id={m.id} name={m.name} /> : undefined
      }
      aside={
        <>
          <DetailSection title={ta("admin.staff.overview")} id="overview">
            <Facts
              cols={1}
              items={[
                {
                  label: ta("admin.staff.email"),
                  value: <span className="break-all">{m.email ?? "—"}</span>,
                },
                {
                  label: ta("admin.staff.phoneLabel"),
                  value: <span className="num">{m.phoneMasked ?? "—"}</span>,
                },
                {
                  label: ta("admin.staff.col.mfa"),
                  value: m.mfaEnabled ? ta("admin.staff.mfaOn") : ta("admin.staff.mfaOff"),
                  hint: m.mfaEnabled && !locked ? ta("admin.staff.resetMfaHint") : undefined,
                },
                {
                  label: ta("admin.staff.col.lastSignIn"),
                  value: m.lastSignInAt ? dateTime(m.lastSignInAt) : ta("admin.staff.never"),
                  hint: m.lastSignInIp
                    ? ta("admin.staff.fromIp", { ip: m.lastSignInIp })
                    : undefined,
                },
              ]}
            />
            <p className="mt-4 text-body-sm">
              <Link
                href={`/audit?actorId=${m.id}`}
                className="font-medium text-navy underline-offset-2 hover:underline"
              >
                {ta("admin.staff.viewAudit")}
              </Link>
            </p>
          </DetailSection>
          <DetailSection title={ta("admin.staff.activity")} id="activity" flush>
            {d.activity.length === 0 ? (
              <p className="px-4 py-5 text-body-sm text-ink-2">{ta("admin.staff.activityEmpty")}</p>
            ) : (
              <ol className="divide-y divide-line">
                {d.activity.slice(0, 20).map((a) => (
                  <li key={a.id} className="px-4 py-2.5">
                    <p className="text-body-sm break-words text-ink">{auditActionLabel(a.action)}</p>
                    <code className="block font-mono text-caption break-all text-ink-3">{a.action}</code>
                    <p className="text-caption text-ink-3">
                      {dateTime(a.createdAt)}
                      {a.actorName
                        ? ` · ${ta("admin.staff.activityBy", { name: a.actorName })}`
                        : ""}
                    </p>
                    {a.reason ? (
                      <p className="text-caption break-words text-ink-2">{a.reason}</p>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </DetailSection>
        </>
      }
    >
      {locked ? (
        <p className="flex items-start gap-2 rounded-md border border-line bg-navy-subtle px-4 py-3 text-body-sm text-ink">
          <Info size={18} aria-hidden className="mt-px shrink-0 text-navy" />
          <span>{m.owner ? ta("admin.staff.ownerNote") : ta("admin.staff.selfNote")}</span>
        </p>
      ) : null}
      <DetailSection title={ta("admin.staff.rolesTitle")} id="roles">
        <StaffRolesForm id={m.id} roles={m.roles} matrix={matrix} locked={locked} />
      </DetailSection>
      <DetailSection
        title={ta("admin.staff.sessions")}
        id="sessions"
        flush
        action={
          !m.owner && d.sessions.some((s) => !s.current) ? (
            <SignOutEverywhere id={m.id} name={m.name} />
          ) : undefined
        }
      >
        {d.sessions.length === 0 ? (
          <p className="px-4 py-5 text-body-sm text-ink-2">{ta("admin.staff.sessionsEmpty")}</p>
        ) : (
          <ul className="divide-y divide-line">
            {d.sessions.map((s) => (
              <li
                key={s.id}
                className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <Desktop size={20} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-body-sm font-medium text-ink">
                      {s.device}
                      <Chip tone={s.admin ? "navy" : "neutral"}>
                        {s.admin ? ta("admin.staff.sessionAdmin") : ta("admin.staff.sessionShop")}
                      </Chip>
                      {s.current ? (
                        <Chip tone="success">{ta("admin.staff.thisDevice")}</Chip>
                      ) : null}
                    </p>
                    <p className="text-caption text-ink-3">
                      {ta("admin.staff.sessionMeta", {
                        created: dateTime(s.createdAt),
                        seen: ago(s.lastSeenAt, now),
                      })}
                      {s.ip ? ` · ${ta("admin.staff.fromIp", { ip: s.ip })}` : ""}
                    </p>
                  </div>
                </div>
                {!s.current && !m.owner ? (
                  <div className="shrink-0">
                    <SignOutSession id={m.id} sessionId={s.id} device={s.device} />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </DetailSection>
    </DetailLayout>
  );
}
