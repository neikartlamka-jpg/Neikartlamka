import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Brand } from "@/components/nav";
import { MfaSetup } from "@/components/mfa-setup";
import { SignOutButton } from "@/components/sign-out";
import { adminSessionState, getMe, isAdmin, safeNext } from "@/lib/session";

export const metadata: Metadata = { title: ta("admin.mfa.setupMetaTitle") };

/**
 * First sign-in of a staff member (and the owner's first sign-in after MFA was switched on): set up an
 * authenticator app before anything else (phase2plan.md exit criteria). Every admin page sends an unverified
 * session here (lib/session.ts); the API refuses everything else until it's done.
 */
export default async function MfaSetupPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const next = safeNext((await searchParams).next);
  const me = await getMe();
  if (!me || !isAdmin(me.roles)) redirect("/signin");
  const state = await adminSessionState();
  if (state === "ok") redirect(next);
  if (state !== "setup") redirect("/signin?mfa=1");
  return (
    <main id="main" className="flex min-h-dvh flex-col items-center bg-canvas px-4 py-8 sm:justify-center sm:py-10">
      <div className="mb-6 sm:mb-8">
        <Brand onDark={false} />
      </div>
      <div className="w-full max-w-lg rounded-md border border-line bg-surface p-5 shadow-e1 sm:p-8">
        <MfaSetup next={next} email={me.email ?? ""} />
      </div>
      <div className="mt-4">
        <SignOutButton />
      </div>
    </main>
  );
}
