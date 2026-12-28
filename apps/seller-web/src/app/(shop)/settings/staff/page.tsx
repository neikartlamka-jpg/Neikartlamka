import type { Metadata } from "next";
import { ROLE_HINT, ROLE_LABEL, STAFF_ROLES } from "@toumun/contracts";
import { PageHeader, Panel } from "@/components/hub";
import { InviteStaff, StaffRow, InviteRow } from "@/components/staff-manager";
import { requirePermission, userApi } from "@/lib/session";
import { ts } from "@toumun/i18n/seller";

export const metadata: Metadata = { title: ts("seller.nav.staff") };

/** Settings → Staff: the owner invites helpers and sets what each can do (packages/contracts/src/staff.ts). */
export default async function StaffPage() {
  await requirePermission("staff");
  const { members, invites } = await (await userApi()).staff.list({});
  return (
    <div className="max-w-3xl">
      <PageHeader
        title={ts("seller.nav.staff")}
        crumbs={[{ href: "/settings", label: ts("seller.nav.shopSettings") }]}
        description={ts("seller.staff.pageDescription")}
      />

      <Panel title={ts("seller.staff.inviteSomeone")} id="invite" bodyClassName="p-4">
        <InviteStaff />
      </Panel>

      <Panel
        title={ts("seller.staff.peopleCount", { count: members.length })}
        id="members"
        className="mt-4"
        description={ts("seller.staff.changesImmediate")}
      >
        <ul className="divide-y divide-line">
          {members.map((m) => (
            <StaffRow key={m.userId} member={m} />
          ))}
        </ul>
      </Panel>

      {invites.length > 0 ? (
        <Panel
          title={ts("seller.staff.waitingCount", { count: invites.length })}
          id="invites"
          className="mt-4"
          description={ts("seller.staff.waitingHintWeb")}
        >
          <ul className="divide-y divide-line">
            {invites.map((i) => (
              <InviteRow key={i.id} invite={i} />
            ))}
          </ul>
        </Panel>
      ) : null}

      <section aria-labelledby="roles" className="mt-6">
        <h2 id="roles" className="text-body-sm font-semibold text-ink">
          {ts("seller.staff.rolesHeading")}
        </h2>
        <dl className="mt-2 grid gap-2 text-body-sm sm:grid-cols-2">
          {(["owner", ...STAFF_ROLES] as const).map((r) => (
            <div key={r} className="rounded-sm border border-line bg-surface px-3 py-2.5">
              <dt className="font-medium text-ink">{ROLE_LABEL[r]}</dt>
              <dd className="text-caption text-ink-3">{ROLE_HINT[r]}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
