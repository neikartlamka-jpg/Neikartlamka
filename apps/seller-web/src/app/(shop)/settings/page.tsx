import type { Metadata } from "next";
import Link from "next/link";
import { CaretRight, UsersThree } from "@phosphor-icons/react/ssr";
import { PageHeader } from "@/components/hub";
import { SettingsForm } from "@/components/settings-form";
import { SignOutButton } from "@/components/sign-out";
import { requirePermission, userApi } from "@/lib/session";
import { ts } from "@toumun/i18n/seller";

export const metadata: Metadata = { title: ts("seller.nav.shopSettings") };

export default async function SettingsPage() {
  const home = await requirePermission("settings");
  const api = await userApi();
  const [settings, localities] = await Promise.all([
    api.onboarding.settings({}),
    api.location.localities({}).catch(() => []),
  ]);
  return (
    <div className="max-w-3xl">
      <PageHeader
        title={ts("seller.nav.shopSettings")}
        description={ts("seller.settings.pageDescription", { name: settings.name })}
      />
      {home.me.permissions.includes("staff") ? (
        <Link
          href="/settings/staff"
          className="mb-5 flex min-h-14 items-center gap-3 rounded-sm border border-line bg-surface px-4 py-2 hover:bg-canvas"
        >
          <UsersThree size={20} aria-hidden className="shrink-0 text-navy" />
          <span className="min-w-0 flex-1">
            <span className="block text-body-sm font-medium text-ink">{ts("seller.nav.staff")}</span>
            <span className="block truncate text-caption text-ink-3">
              {ts("seller.settings.staffLinkHint")}
            </span>
          </span>
          <CaretRight size={16} aria-hidden className="text-ink-3" />
        </Link>
      ) : null}
      <SettingsForm
        settings={settings}
        localities={localities.filter((l) => l.serviceable).map((l) => l.name)}
      />
      <div className="mt-10 border-t border-line pt-6 lg:hidden">
        <SignOutButton />
      </div>
    </div>
  );
}
