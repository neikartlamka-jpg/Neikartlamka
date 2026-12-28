import type { Metadata } from "next";
import Link from "@/components/link";
import { AccountShell } from "@/components/account/account-shell";
import { NotificationList } from "@/components/account/notification-list";
import { requireMe, userApi } from "@/lib/session";
import { richText } from "@/lib/rich-text";

import { getT } from "@/lib/prefs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("account.notifications"), robots: { index: false } };
}

export default async function NotificationsPage() {
  await requireMe("/account/notifications");
  const t = await getT();
  const { items } = await (await userApi()).notifications.list({ limit: 100 });
  return (
    <AccountShell
      active="notifications"
      title={t("account.notifications")}
      intro={richText(t("web.account.notifications.intro"), {
        link: (
          <Link href="/account/settings" className="font-medium text-navy hover:underline">
            {t("web.account.notifications.settingsLink")}
          </Link>
        ),
      })}
    >
      <NotificationList initial={items} />
    </AccountShell>
  );
}
