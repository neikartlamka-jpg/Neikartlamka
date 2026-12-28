import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth-shell";
import { SellerAuth } from "@/components/seller-auth";
import { authOptions } from "@/lib/auth-options";
import { getMe, safeNext } from "@/lib/session";
import { ts } from "@toumun/i18n/seller";

export const metadata: Metadata = { title: ts("seller.auth.createAnAccount") };

/** Old links to /signup still work: the sign-in card opens on Email → Create account. */
export default async function SignUpPage({ searchParams }: PageProps<"/signup">) {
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
        emailMode="create"
      />
    </AuthShell>
  );
}
