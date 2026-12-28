import type { Metadata } from "next";
import Link from "next/link";
import { ts } from "@toumun/i18n/seller";
import { PageHeader } from "@/components/hub";
import { NotificationList } from "@/components/notification-list";
import { requireShop, userApi } from "@/lib/session";

export const metadata: Metadata = { title: ts("seller.notifications.title") };

export default async function NotificationsPage() {
  await requireShop();
  const { items } = await (await userApi()).notifications.list({ unreadOnly: false, limit: 100 });
  return (
    <div className="max-w-3xl">
      <PageHeader
        title={ts("seller.notifications.title")}
        description={
          <>
            {ts("seller.notifications.description")}{" "}
            <Link href="/account#notify" className="font-medium text-navy hover:underline">
              {ts("seller.notifications.account")}
            </Link>
            .
          </>
        }
      />
      <NotificationList initial={items} />
    </div>
  );
}
