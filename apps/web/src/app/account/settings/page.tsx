import type { Metadata } from "next";
import { safe } from "@toumun/api-client";
import { AccountShell } from "@/components/account/account-shell";
import {
  PrivacySettings,
  SignedInDevices,
  SignInSecurity,
} from "@/components/account/security-settings";
import { SettingsForm } from "@/components/account/settings-form";
import { PreferencesPanel } from "@/components/prefs-controls";
import { getPrefs, getT } from "@/lib/prefs";
import { requireMe, userApi } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("account.settings"), robots: { index: false } };
}

export default async function SettingsPage({ searchParams }: PageProps<"/account/settings">) {
  await requireMe("/account/settings");
  const t = await getT();
  const sp = await searchParams;
  const api = await userApi();
  const [settings, methods, devices, consents, prefs] = await Promise.all([
    api.account.settings({}),
    safe(api.account.signInMethods({})),
    safe(api.account.devices({})),
    safe(api.account.consents({})),
    getPrefs(),
  ]);
  return (
    <AccountShell
      active="settings"
      title={t("account.settings")}
      intro={t("web.account.settings.intro")}
    >
      <SettingsForm
        initial={settings}
        security={
          <>
            <PreferencesPanel dataSaverChoice={prefs.dataSaverChoice} />
            {methods.data ? (
              <SignInSecurity initial={methods.data} linkError={Boolean(sp.linkError)} />
            ) : null}
            {devices.data ? <SignedInDevices initial={devices.data} /> : null}
            {consents.data ? <PrivacySettings initial={consents.data} /> : null}
          </>
        }
      />
    </AccountShell>
  );
}
