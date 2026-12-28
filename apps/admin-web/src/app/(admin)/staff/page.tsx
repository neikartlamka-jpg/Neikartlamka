import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { Check, EnvelopeSimple, UsersThree } from "@phosphor-icons/react/ssr";
import { DataTable, tableParams, type Row } from "@/components/data-table";
import { InviteActions } from "@/components/governance/invite-actions";
import { ROLE_ORDER } from "@/components/governance/roles";
import { StaffInvite } from "@/components/governance/staff-invite";
import { HelpLink } from "@/components/help-link";
import { roleLabel } from "@/components/role-label";
import { Chip, PageHeader, Panel } from "@/components/ui";
import { ago, dateTime } from "@/lib/format";
import { routeDescription, routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: routeTitle("staff") };

export default async function StaffPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePermission("staff.manage");
  const params = tableParams(await searchParams);
  const q = params.q?.trim().slice(0, 80) || undefined;
  const { members, invites, roles } = await (await userApi()).admin.staff.list({ q });
  const now = new Date().getTime();
  const waiting = invites.filter((i) => i.status === "pending");
  const recent = invites.filter((i) => i.status !== "pending").slice(0, 5);
  const matrix = ROLE_ORDER.map((r) => roles.find((x) => x.role === r)).filter(
    (x) => x !== undefined,
  );

  const rows: Row[] = members.map((m) => ({
    id: m.id,
    href: `/staff/${m.id}`,
    label: m.name,
    tone: m.status === "deactivated" ? "danger" : undefined,
    cells: {
      name: (
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-1.5">
            <Link href={`/staff/${m.id}`} className="font-medium break-words text-ink hover:underline">
              {m.name}
            </Link>
            {m.owner ? <Chip tone="navy">{ta("admin.staff.owner")}</Chip> : null}
            {m.me ? <Chip>{ta("admin.staff.you")}</Chip> : null}
          </span>
          <span className="block text-caption break-all text-ink-3">
            {m.email ?? m.phoneMasked ?? "—"}
          </span>
        </span>
      ),
      roles: <span className="break-words">{roleLabel(m.roles)}</span>,
      status:
        m.status === "active" ? (
          <Chip tone="success">{ta("admin.staff.active")}</Chip>
        ) : (
          <Chip tone="danger">{ta("admin.staff.deactivated")}</Chip>
        ),
      mfa: m.mfaEnabled ? (
        <Chip tone="success">{ta("admin.staff.mfaOn")}</Chip>
      ) : (
        <Chip tone="warning">{ta("admin.staff.mfaOff")}</Chip>
      ),
      lastSignIn: m.lastSignInAt ? (
        <span className="text-body-sm">
          {ago(m.lastSignInAt, now)}
          {m.lastSignInIp ? (
            <span className="num block text-caption text-ink-3">
              {ta("admin.staff.fromIp", { ip: m.lastSignInIp })}
            </span>
          ) : null}
        </span>
      ) : (
        <span className="text-ink-3">{ta("admin.staff.never")}</span>
      ),
      sessions: <span className="num">{m.activeSessions}</span>,
    },
  }));

  return (
    <>
      <PageHeader
        title={routeTitle("staff")}
        description={routeDescription("staff")}
        meta={<HelpLink article="staff-roles" topic={routeTitle("staff")} />}
        actions={<StaffInvite matrix={matrix} />}
      />
      <div className="grid min-w-0 gap-5 2xl:grid-cols-[minmax(0,1fr)_24rem] 2xl:items-start">
        <div className="flex min-w-0 flex-col gap-5">
          <DataTable
            id="staff"
            caption={ta("admin.staff.members")}
            path="/staff"
            params={params}
            views={false}
            search={{ placeholder: ta("admin.staff.search") }}
            columns={[
              { key: "name", header: ta("admin.staff.col.name"), primary: true, width: "30%" },
              { key: "roles", header: ta("admin.staff.col.roles") },
              { key: "status", header: ta("admin.staff.col.status") },
              { key: "mfa", header: ta("admin.staff.col.mfa") },
              { key: "lastSignIn", header: ta("admin.staff.col.lastSignIn") },
              {
                key: "sessions",
                header: ta("admin.staff.col.sessions"),
                numeric: true,
                hidden: true,
              },
            ]}
            rows={rows}
            empty={{
              icon: <UsersThree size={40} aria-hidden />,
              title: ta("admin.staff.emptyMembers"),
              body: ta("admin.staff.emptyMembersBody"),
            }}
          />
          <Panel id="staff-invites" title={ta("admin.staff.invites")} bodyClassName="p-0">
            {waiting.length + recent.length === 0 ? (
              <p className="px-4 py-6 text-center text-body-sm text-ink-2">
                {ta("admin.staff.invitesEmpty")}
              </p>
            ) : (
              <ul className="divide-y divide-line">
                {[...waiting, ...recent].map((i) => (
                  <li
                    key={i.id}
                    className="flex flex-col gap-3 px-4 py-3.5 md:flex-row md:items-start md:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2">
                        <EnvelopeSimple size={16} aria-hidden className="shrink-0 text-ink-3" />
                        <span className="font-medium break-all text-ink">{i.email}</span>
                        <Chip
                          tone={
                            i.status === "pending"
                              ? "warning"
                              : i.status === "accepted"
                                ? "success"
                                : "neutral"
                          }
                        >
                          {ta(`admin.staff.inviteStatus.${i.status}`)}
                        </Chip>
                      </p>
                      <p className="mt-0.5 text-body-sm text-ink-2">
                        {[i.name, roleLabel(i.roles)].filter(Boolean).join(" · ")}
                      </p>
                      <p className="mt-0.5 text-caption text-ink-3">
                        {i.status === "pending"
                          ? ta("admin.staff.inviteMeta", {
                              by: i.invitedBy ?? "—",
                              ago: ago(i.createdAt, now),
                              expires: dateTime(i.expiresAt),
                            })
                          : ta("admin.staff.inviteMetaDone", {
                              by: i.invitedBy ?? "—",
                              ago: ago(i.createdAt, now),
                            })}
                      </p>
                    </div>
                    {i.status === "pending" || i.status === "expired" ? (
                      <div className="shrink-0">
                        <InviteActions id={i.id} email={i.email} />
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
        <Panel id="staff-roles" title={ta("admin.staff.roles")} className="2xl:sticky 2xl:top-20">
          <p className="text-body-sm text-ink-2">{ta("admin.staff.rolesLead")}</p>
          <div className="mt-3 grid items-start gap-2 md:grid-cols-2 2xl:grid-cols-1">
            {matrix.map((m) => (
              <details key={m.role} className="group rounded-sm border border-line">
                <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3 py-2 text-body-sm">
                  <span className="min-w-0">
                    <span className="block font-medium text-ink">{m.label}</span>
                    <span className="block text-caption text-ink-2">
                      {ta(`admin.staff.roleHint.${m.role}`)}
                    </span>
                  </span>
                  <span className="num shrink-0 text-caption text-ink-3">
                    {ta("admin.staff.permCount", { count: m.permissions.length })}
                  </span>
                </summary>
                <ul className="grid gap-1 border-t border-line px-3 py-2.5">
                  {m.permissions.map((p) => (
                    <li key={p} className="flex items-center gap-2 text-caption text-ink-2">
                      <Check
                        size={12}
                        weight="bold"
                        aria-hidden
                        className="shrink-0 text-success"
                      />
                      <code className="font-mono break-all">{p}</code>
                    </li>
                  ))}
                </ul>
              </details>
            ))}
          </div>
        </Panel>
      </div>
    </>
  );
}
