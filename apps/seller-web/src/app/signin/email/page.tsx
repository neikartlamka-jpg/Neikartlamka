import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth-shell";
import { SellerAuth } from "@/components/seller-auth";
import { authOptions } from "@/lib/auth-options";
import { getMe, safeNext } from "@/lib/session";
import { ts } from "@toumun/i18n/seller";

export const metadata: Metadata = { title: ts("seller.auth.signInWithEmail") };

export default async function EmailSignInPage({ searchParams }: PageProps<"/signin/email">) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  if (await getMe()) redirect(next);
  const { google, turnstileSiteKey } = await authOptions();
  return (
    <AuthShell>
      <SellerAuth
        next={next}
        google={google}
        turnstileSiteKey={turnstileSiteKey}
        method="email"
        emailMode="signin"
        verified={sp.verified === "1"}
      />
    </AuthShell>
  );
}
