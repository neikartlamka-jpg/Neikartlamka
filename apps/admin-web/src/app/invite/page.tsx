import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { LinkBreak } from "@phosphor-icons/react/ssr";
import type { StaffInvitePreview } from "@toumun/contracts";
import { InviteAccept } from "@/components/governance/invite-accept";
import { Brand } from "@/components/nav";
import { roleLabel } from "@/components/role-label";
import { dateTime } from "@/lib/format";

export const metadata: Metadata = { title: ta("admin.invite.metaTitle"), robots: { index: false } };

const API = process.env.API_URL ?? "http://localhost:4000";

/** Public: someone opens the link from their invitation email, chooses a password, then signs in and sets up MFA. */
export default async function InvitePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = (await searchParams).token;
  const token = typeof raw === "string" && /^[A-Za-z0-9_-]{20,100}$/.test(raw) ? raw : null;
  let invite: StaffInvitePreview | null = null;
  let problem: string | null = null;
  if (token) {
    const res = await fetch(`${API}/admin/auth/invite?token=${encodeURIComponent(token)}`, {
      cache: "no-store",
    }).catch(() => null);
    if (res?.ok) invite = (await res.json()) as StaffInvitePreview;
  }
  if (invite && invite.status !== "pending") problem = ta(`admin.invite.${invite.status}`);

  return (
    <main
      id="main"
      className="flex min-h-dvh flex-col items-center bg-canvas px-4 py-8 sm:justify-center sm:py-10"
    >
      <div className="mb-6 sm:mb-8">
        <Brand onDark={false} />
      </div>
      <div className="max-w-md w-full rounded-md border border-line bg-surface p-5 shadow-e1 sm:p-8">
        {invite && !problem ? (
          <>
            <h1 className="text-h2 font-semibold text-ink">{ta("admin.invite.title")}</h1>
            <p className="mt-1.5 text-body-sm break-words text-ink-2">
              {ta("admin.invite.lead", { roles: roleLabel(invite.roles), email: invite.email })}
            </p>
            <p className="mt-1 text-caption text-ink-3">
              {ta("admin.invite.expires", { when: dateTime(invite.expiresAt) })}
            </p>
            <InviteAccept token={token!} email={invite.email} />
          </>
        ) : (
          <div className="flex flex-col items-center gap-2 text-center">
            <LinkBreak size={40} aria-hidden className="text-control" />
            <h1 className="text-h2 font-semibold text-ink">{ta("admin.invite.badTitle")}</h1>
            <p className="text-body-sm text-ink-2">{problem ?? ta("admin.invite.badBody")}</p>
            {invite?.status === "accepted" ? (
              <Link
                href="/signin"
                className="mt-2 inline-flex min-h-11 items-center font-medium text-navy hover:underline"
              >
                {ta("admin.invite.signIn")}
              </Link>
            ) : null}
          </div>
        )}
      </div>
    </main>
  );
}
