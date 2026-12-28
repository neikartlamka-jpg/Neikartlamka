import type { Metadata } from "next";
import { AuthShell } from "@/components/auth-shell";
import { ForgotPasswordCard } from "@/components/seller-auth";
import { safeNext } from "@/lib/session";
import { ts } from "@toumun/i18n/seller";

export const metadata: Metadata = { title: ts("seller.auth.resetTitle") };

export default async function ForgotPasswordPage({ searchParams }: PageProps<"/forgot-password">) {
  const sp = await searchParams;
  return (
    <AuthShell>
      <ForgotPasswordCard next={safeNext(sp.next)} />
    </AuthShell>
  );
}
