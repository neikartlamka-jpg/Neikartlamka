"use client";

import { formatDateTime } from "@toumun/utils/date";
import { useState } from "react";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { Bell, Checks } from "@phosphor-icons/react";
import type { InAppNotification } from "@toumun/contracts";
import { Button, cn, EmptyState } from "@toumun/ui-web";
import { NOTIFICATIONS_CHANGED } from "@/lib/account-links";
import { clientApi, errorMessage } from "@/lib/client-api";
import { useT } from "@toumun/i18n/react";

const PANEL = "rounded-md bg-surface shadow-e1 ring-1 ring-line/70";

export function NotificationList({ initial }: { initial: InAppNotification[] }) {
  const router = useRouter();
  const t = useT();
  const [items, setItems] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unread = items.filter((n) => !n.readAt).length;

  const changed = () => {
    window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
    router.refresh();
  };

  async function markAll() {
    setBusy(true);
    setError(null);
    try {
      await clientApi.notifications.markAllRead({});
      const now = new Date().toISOString();
      setItems((all) => all.map((n) => ({ ...n, readAt: n.readAt ?? now })));
      changed();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function markOne(id: string) {
    setItems((all) =>
      all.map((n) => (n.id === id ? { ...n, readAt: n.readAt ?? new Date().toISOString() } : n)),
    );
    try {
      await clientApi.notifications.markRead({ ids: [id] });
      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
    } catch {
      /* the next visit shows it unread again; nothing else to do */
    }
  }

  if (items.length === 0) {
    return (
      <EmptyState
        className={PANEL}
        title={t("web.account.notifications.empty")}
        body={t("web.account.notifications.emptyBody")}
      />
    );
  }

  return (
    <section aria-label={t("account.notifications")} className={PANEL}>
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5 sm:px-5">
        <p className="text-body-sm text-ink-2" aria-live="polite">
          {t("web.account.notifications.unread", { count: unread })}
        </p>
        <Button variant="ghost" size="sm" onClick={markAll} loading={busy} disabled={!unread}>
          <Checks size={16} aria-hidden /> {t("web.account.notifications.markAll")}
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
                <span
                  className="mt-2 size-2.5 shrink-0 rounded-full bg-navy"
                  aria-label={t("web.account.notifications.unreadDot")}
                />
              ) : null}
            </>
          );
          const cls = "flex w-full gap-3 px-4 py-3 text-left hover:bg-canvas sm:px-5";
          return (
            <li key={n.id}>
              {n.href ? (
                <Link href={n.href} className={cls} onClick={() => void markOne(n.id)}>
                  {inner}
                </Link>
              ) : (
                <button type="button" className={cls} onClick={() => void markOne(n.id)}>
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
