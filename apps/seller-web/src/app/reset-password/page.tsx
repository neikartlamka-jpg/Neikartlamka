import type { Metadata } from "next";
import { AuthShell } from "@/components/auth-shell";
import { ResetPasswordCard } from "@/components/seller-auth";
import { ts } from "@toumun/i18n/seller";

export const metadata: Metadata = { title: ts("seller.auth.newPasswordTitle") };

export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  const sp = await searchParams;
  const token = typeof sp.token === "string" && sp.token ? sp.token : null;
  return (
    <AuthShell>
      <ResetPasswordCard token={token} linkError={typeof sp.error === "string"} />
    </AuthShell>
  );
}
