import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ShieldCheck } from "@phosphor-icons/react/ssr";
import { Brand } from "@/components/nav";
import { SignIn } from "@/components/sign-in";
import { SignOutButton } from "@/components/sign-out";
import { adminSessionState, getMe, isAdmin, safeNext } from "@/lib/session";

export const metadata: Metadata = { title: ta("admin.signin.metaTitle") };

export default async function SignInPage({ searchParams }: PageProps<"/signin">) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  const signedIn = await getMe();
  const state = signedIn != null && isAdmin(signedIn.roles) ? await adminSessionState() : null;
  // Signed in with the password but no authenticator yet: finish the set-up first.
  if (state === "setup") redirect(next === "/" ? "/mfa/setup" : `/mfa/setup?next=${encodeURIComponent(next)}`);
  const needsSecondStep = state === "verify" || sp.mfa === "1";
  const expired = state === "dead" || state === "verify";
  // An admin whose session the API ended (idle or 12 h) signs in again instead of bouncing back.
  const me = expired ? null : signedIn;
  if (me && isAdmin(me.roles)) redirect(next);
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <aside className="bg-rail relative hidden flex-col justify-between overflow-hidden p-10 text-white lg:flex">
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-1 bg-[linear-gradient(90deg,var(--color-navy)_0_70%,var(--color-thread)_70%_74%,var(--color-navy)_74%)]"
        />
        <Brand />
        <div className="max-w-sm">
          <p className="text-display font-semibold">{ta("admin.signin.tagline")}</p>
          <p className="text-rail-ink mt-3 text-body">{ta("admin.signin.pitch")}</p>
        </div>
        <p className="text-rail-muted flex items-center gap-2 text-caption">
          <ShieldCheck size={16} aria-hidden /> {ta("admin.signin.staffOnly")}
        </p>
      </aside>
      <main id="main" className="flex flex-col items-center justify-center px-4 py-10">
        <div className="mb-8 lg:hidden">
          <Brand onDark={false} />
        </div>
        <div className="max-w-sm w-full">
          {me ? (
            <div
              role="alert"
              className="mb-6 rounded-md border border-warning/30 bg-warning-subtle p-4 text-body-sm text-warning"
            >
              <p className="font-semibold">{ta("admin.signin.notAdminTitle")}</p>
              <p className="mt-1">
                {ta("admin.signin.notAdminBody", { name: me.name || ta("admin.signin.aCustomer") })}
              </p>
              <div className="mt-2 -ml-3">
                <SignOutButton />
              </div>
            </div>
          ) : null}
          {needsSecondStep ? (
            <p
              role="status"
              className="mb-6 rounded-md border border-line bg-sunken p-4 text-body-sm text-ink-2"
            >
              {ta("admin.mfa.signInAgain")}
            </p>
          ) : expired || sp.expired ? (
            <p
              role="status"
              className="mb-6 rounded-md border border-line bg-sunken p-4 text-body-sm text-ink-2"
            >
              {ta("admin.signin.expired")}
            </p>
          ) : null}
          {!me ? <SignIn next={next} /> : null}
        </div>
      </main>
    </div>
  );
}
