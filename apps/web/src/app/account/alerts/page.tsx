import type { Metadata } from "next";
import { AccountShell } from "@/components/account/account-shell";
import { AlertList } from "@/components/discovery/alert-list";
import { requireMe, userApi } from "@/lib/session";
import { getT } from "@/lib/prefs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("account.alerts"), robots: { index: false } };
}

export default async function AlertsPage() {
  await requireMe("/account/alerts");
  const t = await getT();
  const alerts = await (await userApi()).engagement.alerts({});
  return (
    <AccountShell active="alerts" title={t("account.alerts")} intro={t("web.account.alerts.intro")}>
      <AlertList initial={alerts} />
    </AccountShell>
  );
}
