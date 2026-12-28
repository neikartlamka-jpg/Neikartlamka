"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, Checks } from "@phosphor-icons/react";
import type { InAppNotification } from "@toumun/contracts";
import { Button, cn, EmptyState } from "@toumun/ui-web";
import { formatDateTime } from "@toumun/utils/date";
import { ts } from "@toumun/i18n/seller";
import { clientApi, errorMessage } from "@/lib/client-api";

/** Fired on window when notifications are marked read, so the bell in the top bar updates its count. */
export const NOTIFICATIONS_CHANGED = "neikart-seller:notifications";

const PANEL = "rounded-sm border border-line bg-surface";

/** Only paths inside Seller Hub open as links; anything else just marks the notification read. */
/** Hub links only. A shop owner's own shopping updates point at customer order pages, which live on the shop site. */
const CUSTOMER_ORDER = /^\/orders\/[0-9a-f-]{36}/i;
const hubHref = (href: string | null) =>
  href && href.startsWith("/") && !href.startsWith("//") && !CUSTOMER_ORDER.test(href)
    ? href
    : null;

export function NotificationList({ initial }: { initial: InAppNotification[] }) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unread = items.filter((n) => !n.readAt).length;

  async function markAll() {
    setBusy(true);
    setError(null);
    try {
      await clientApi.notifications.markAllRead({});
      const now = new Date().toISOString();
      setItems((all) => all.map((n) => ({ ...n, readAt: n.readAt ?? now })));
      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function markOne(n: InAppNotification) {
    if (n.readAt) return;
    setItems((all) =>
      all.map((x) => (x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x)),
    );
    try {
      await clientApi.notifications.markRead({ ids: [n.id] });
      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
    } catch {
      /* the next visit shows it unread again; nothing else to do */
    }
  }

  if (items.length === 0) {
    return (
      <EmptyState
        className={PANEL}
        title={ts("seller.notifications.empty")}
        body={ts("seller.notifications.emptyBody")}
      />
    );
  }

  return (
    <section aria-label={ts("seller.notifications.title")} className={PANEL}>
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <p className="text-body-sm text-ink-2" aria-live="polite">
          {unread
            ? ts("seller.notifications.unreadCount", { count: unread })
            : ts("seller.notifications.allCaughtUp")}
        </p>
        <Button variant="ghost" size="sm" onClick={markAll} loading={busy} disabled={!unread}>
          <Checks size={16} aria-hidden /> {ts("seller.notifications.markAllAsRead")}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="px-4 py-2 text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      <ul className="divide-y divide-line">
        {items.map((n) => {
          const inner = (
            <>
              <span
                className={cn(
                  "mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-full",
                  n.readAt ? "bg-sunken text-ink-3" : "bg-navy-subtle text-navy",
                )}
              >
                <Bell size={18} aria-hidden weight={n.readAt ? "regular" : "fill"} />
              </span>
              <span className="min-w-0 flex-1">
                <span className={cn("block text-body-sm text-ink", !n.readAt && "font-semibold")}>
                  {n.title}
                </span>
                <span className="block text-body-sm [overflow-wrap:anywhere] break-words text-ink-2">
                  {n.body}
                </span>
                <span className="mt-0.5 block text-caption text-ink-3 tabular-nums">
                  {formatDateTime(n.createdAt)}
                </span>
              </span>
              {!n.readAt ? (
                <span className="mt-2 size-2.5 shrink-0 rounded-full bg-navy" aria-label={ts("seller.notifications.unread")}
                />
              ) : null}
            </>
          );
          const cls = "flex w-full gap-3 px-4 py-3 text-left hover:bg-canvas";
          const href = hubHref(n.href);
          return (
            <li key={n.id}>
              {href ? (
                <Link href={href} className={cls} onClick={() => void markOne(n)}>
                  {inner}
                </Link>
              ) : (
                <button type="button" className={cls} onClick={() => void markOne(n)}>
                  {inner}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
