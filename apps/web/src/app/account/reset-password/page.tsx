import type { Metadata } from "next";
import { AuthShell } from "@/components/account/auth-shell";
import { getT } from "@/lib/prefs";
import { ResetPassword } from "@/components/account/email-auth";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("web.auth.reset.title"), robots: { index: false } };
}

export default async function ResetPasswordPage({
  searchParams,
}: PageProps<"/account/reset-password">) {
  const sp = await searchParams;
  const token = typeof sp.token === "string" && sp.token ? sp.token : null;
  return (
    <AuthShell>
      <ResetPassword token={token} linkError={typeof sp.error === "string"} />
    </AuthShell>
  );
}
