import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Brand } from "@/components/nav";
import { StaffConsent } from "@/components/staff-consent";
import { SignOutButton } from "@/components/sign-out";
import { requireAdminSession, safeNext } from "@/lib/session";

export const metadata: Metadata = { title: ta("admin.consent.metaTitle") };

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

/**
 * AD2: staff agree to the Terms of Use and Privacy Policy before entering the panel, on the first sign-in and
 * whenever either changes. Every admin page sends staff here until it's recorded (lib/session.ts requireAdmin).
 */
export default async function ConsentPage({ searchParams }: PageProps<"/consent">) {
  const me = await requireAdminSession();
  const next = safeNext((await searchParams).next);
  if (!me.consentRequired) redirect(next);
  return (
    <main
      id="main"
      className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-10"
    >
      <div className="mb-8">
        <Brand onDark={false} />
      </div>
      <div className="max-w-md w-full rounded-md border border-line bg-surface p-6 shadow-e1 sm:p-8">
        <StaffConsent
          next={next}
          name={me.name}
          termsUrl={`${SITE}/legal/terms`}
          privacyUrl={`${SITE}/legal/privacy`}
        />
      </div>
      <div className="mt-4">
        <SignOutButton />
      </div>
    </main>
  );
}
