import type { Metadata } from "next";
import { AuthShell } from "@/components/account/auth-shell";
import { getT } from "@/lib/prefs";
import { ForgotPassword } from "@/components/account/email-auth";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("web.auth.meta.forgot"), robots: { index: false } };
}

export default function ForgotPasswordPage() {
  return (
    <AuthShell>
      <ForgotPassword />
    </AuthShell>
  );
}
