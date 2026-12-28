import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth-shell";
import { SellerAuth } from "@/components/seller-auth";
import { authOptions } from "@/lib/auth-options";
import { getMe, safeNext } from "@/lib/session";
import { ts } from "@toumun/i18n/seller";

export const metadata: Metadata = { title: ts("seller.auth.signIn") };

export default async function SignInPage({ searchParams }: PageProps<"/signin">) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  if (await getMe()) redirect(next);
  const { google, turnstileSiteKey } = await authOptions();
  // Google sends a new address back with error=signup_disabled: the card asks for consent first.
  const error = typeof sp.error === "string" ? sp.error : null;
  const googleConsent = sp.via === "google" && error === "signup_disabled";
  const googleFailed = error === "google" || (sp.via === "google" && !!error && !googleConsent);
  return (
    <AuthShell>
      <SellerAuth
        next={next}
        google={google}
        turnstileSiteKey={turnstileSiteKey}
        googleConsent={googleConsent}
        method="mobile"
        initialError={
          googleFailed
            ? ts("seller.auth.googleDidntFinishWeb")
            : null
        }
      />
    </AuthShell>
  );
}
