"use client";

import { ta } from "@toumun/i18n/admin";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Bell } from "@phosphor-icons/react";
import type { InAppNotification } from "@toumun/contracts";
import { cn } from "@toumun/ui-web";
import { clientApi } from "@/lib/client-api";
import { ago } from "@/lib/format";

const POLL_MS = 60_000;

/**
 * The panel's bell (phase1plan.md 9.6): every sale, new shop applications, products waiting for approval,
 * complaints, refunds waiting and 1-hour alerts. The count refreshes every minute while the tab is visible.
 */
export function AdminBell() {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<InAppNotification[] | null>(null);
  const [failed, setFailed] = useState(false);

  const refreshCount = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    try {
      setUnread((await clientApi.notifications.unreadCount({})).unread);
    } catch {
      /* the count is a nicety; the next poll tries again */
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void refreshCount(), 0);
    const t = setInterval(() => void refreshCount(), POLL_MS);
    document.addEventListener("visibilitychange", refreshCount);
    return () => {
      clearTimeout(first);
      clearInterval(t);
      document.removeEventListener("visibilitychange", refreshCount);
    };
  }, [refreshCount]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (!next) return;
    setFailed(false);
    try {
      const r = await clientApi.notifications.list({ limit: 20 });
      setItems(r.items);
      setUnread(r.unread);
    } catch {
      setFailed(true);
    }
  }

  async function markAll() {
    try {
      await clientApi.notifications.markAllRead({});
      setUnread(0);
      setItems(
        (xs) => xs?.map((x) => ({ ...x, readAt: x.readAt ?? new Date().toISOString() })) ?? null,
      );
    } catch {
      setFailed(true);
    }
  }

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        aria-label={unread ? ta("admin.bell.labelUnread", { unread: unread > 99 ? "99+" : unread }) : ta("admin.bell.title")}
        className="relative inline-flex size-9 items-center justify-center rounded-sm text-ink-2 hover:bg-sunken hover:text-ink"
      >
        <Bell size={20} weight={unread ? "fill" : "regular"} aria-hidden />
        {unread ? (
          <span className="num absolute -top-0.5 -right-0.5 inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-navy px-1 text-micro font-semibold text-white">
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </button>
      {open ? (
        <div
          id={`${id}-panel`}
          className="absolute top-11 right-0 z-40 w-[min(24rem,calc(100vw-1.5rem))] overflow-hidden rounded-md border border-line bg-surface shadow-e2"
        >
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <p className="text-body-sm font-semibold">{ta("admin.bell.title")}</p>
            <div className="flex items-center gap-3">
              <Link
                href="/sales"
                onClick={() => setOpen(false)}
                className="text-caption font-medium text-navy hover:underline"
              >
                {ta("admin.bell.salesFeed")}
              </Link>
              {unread ? (
                <button
                  type="button"
                  onClick={markAll}
                  className="text-caption font-medium text-ink-2 hover:text-ink"
                >
                  {ta("admin.bell.markAll")}
                </button>
              ) : null}
            </div>
          </div>
          {failed ? (
            <p className="px-4 py-6 text-body-sm text-ink-2">{ta("admin.bell.failed")}</p>
          ) : !items ? (
            <p className="px-4 py-6 text-body-sm text-ink-3">
              {ta("admin.common.loadingEllipsis")}
            </p>
          ) : items.length === 0 ? (
            <p className="px-4 py-6 text-body-sm text-ink-3">{ta("admin.bell.empty")}</p>
          ) : (
            <ul className="max-h-[28rem] divide-y divide-line overflow-y-auto">
              {items.map((n) => {
                const inner = (
                  <>
                    <span className="flex items-start gap-2">
                      {!n.readAt ? (
                        <span
                          className="mt-1.5 size-2 shrink-0 rounded-full bg-navy"
                          aria-label={ta("admin.bell.unread")}
                        />
                      ) : null}
                      <span
                        className={cn(
                          "text-body-sm",
                          n.readAt ? "text-ink-2" : "font-medium text-ink",
                        )}
                      >
                        {n.title}
                      </span>
                    </span>
                    <span className="mt-0.5 line-clamp-2 text-caption text-ink-3">{n.body}</span>
                    <span className="mt-0.5 text-micro text-ink-3">{ago(n.createdAt)}</span>
                  </>
                );
                return (
                  <li key={n.id}>
                    {n.href?.startsWith("/") ? (
                      <Link
                        href={n.href}
                        onClick={() => {
                          setOpen(false);
                          if (!n.readAt)
                            void clientApi.notifications
                              .markRead({ ids: [n.id] })
                              .then((r) => setUnread(r.unread))
                              .catch(() => undefined);
                        }}
                        className="hover:bg-row-hover flex flex-col px-4 py-3"
                      >
                        {inner}
                      </Link>
                    ) : (
                      <div className="flex flex-col px-4 py-3">{inner}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
