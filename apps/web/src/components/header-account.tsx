"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "@/components/link";
import { usePathname } from "next/navigation";
import { Bell, CaretDown, Lifebuoy, User } from "@/components/icons";
import { Avatar, cn } from "@toumun/ui-web";
import { ACCOUNT_LINKS, NOTIFICATIONS_CHANGED, accountLinkText } from "@/lib/account-links";
import { useT } from "@toumun/i18n/react";
import { clientApi } from "@/lib/client-api";
import { useHoverIntent } from "./hover-intent";

/** Unread in-app notifications, refreshed every minute, on focus, and when the list page marks some read. */
function useUnread(signedIn: boolean) {
  const [unread, setUnread] = useState(0);
  const refresh = useCallback(async () => {
    if (!signedIn) return;
    try {
      setUnread((await clientApi.notifications.unreadCount({})).unread);
    } catch {
      /* offline or signed out: keep the last count */
    }
  }, [signedIn]);
  useEffect(() => {
    if (!signedIn) return;
    const first = setTimeout(refresh, 0);
    const t = setInterval(refresh, 60_000);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    window.addEventListener(NOTIFICATIONS_CHANGED, onFocus);
    return () => {
      clearTimeout(first);
      clearInterval(t);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener(NOTIFICATIONS_CHANGED, onFocus);
    };
  }, [signedIn, refresh]);
  return unread;
}

export function NotificationBell({ signedIn }: { signedIn: boolean }) {
  const t = useT();
  const unread = useUnread(signedIn);
  if (!signedIn) return null;
  const label = unread
    ? t("web.header.notificationsUnread", { count: unread > 99 ? "99+" : unread })
    : t("account.notifications");
  return (
    <Link
      href="/account/notifications"
      aria-label={label}
      className="relative inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-white hover:bg-white/10"
    >
      <Bell size={22} aria-hidden />
      {unread ? (
        <span
          aria-hidden="true"
          className="absolute top-1 right-0.5 inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-white px-1 text-caption leading-none font-semibold text-navy tabular-nums"
        >
          {unread > 99 ? "99+" : unread}
        </span>
      ) : null}
    </Link>
  );
}

/** Desktop "Ruth ◯" (or "Sign in") with the account menu on hover intent or click. */
export function AccountMenu({ firstName, fullName }: { firstName: string | null; fullName?: string | null }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    setLastPath(pathname);
    setOpen(false);
  }
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const hover = useHoverIntent(setOpen);

  return (
    <div ref={ref} className="relative" {...hover}>
      <div className="flex items-stretch">
        <Link
          href="/account"
          aria-label={firstName ? t("web.header.accountSignedIn", { name: firstName }) : t("account.signIn")}
          className="inline-flex h-11 max-w-44 items-center gap-2 rounded-sm px-2.5 text-body-sm font-medium text-white hover:bg-white/10"
        >
          {firstName ? (
            <Avatar name={fullName ?? firstName} size={28} className="bg-white/15 text-white" />
          ) : (
            <User size={20} aria-hidden />
          )}
          <span className="truncate">{firstName ?? t("account.signIn")}</span>
        </Link>
        <button
          type="button"
          aria-label={t("account.menu")}
          aria-expanded={open}
          aria-haspopup="true"
          onClick={() => setOpen((o) => !o)}
          className="-ml-1 inline-flex w-6 items-center justify-center rounded-sm text-white/80 hover:bg-white/10"
        >
          <CaretDown size={12} weight="bold" aria-hidden />
        </button>
      </div>
      <div
        data-open={open}
        className={cn(
          "pop absolute top-full right-0 z-50 w-72 rounded-md bg-surface p-2 text-ink shadow-e2 ring-1 ring-line/70",
          "before:absolute before:inset-x-0 before:-top-2 before:h-2",
        )}
      >
        {!firstName ? (
          <div className="border-b border-line p-2 pb-3">
            <Link href="/account" className="flex h-10 items-center justify-center rounded-sm bg-navy text-body-sm font-medium text-white hover:bg-navy-pressed">
              {t("account.signIn")}
            </Link>
            <p className="mt-2 text-center text-caption text-ink-3">{t("account.newHere")}</p>
          </div>
        ) : null}
        <p className="px-2 pt-2 pb-1 text-caption font-semibold tracking-wide text-ink-3 uppercase">{t("account.yours")}</p>
        <ul>
          {ACCOUNT_LINKS.map((l) => (
            <li key={l.key}>
              <Link href={l.href} className="flex min-h-9 items-center rounded-sm px-2 text-body-sm text-ink-2 hover:bg-sunken hover:text-ink">
                {accountLinkText(t, l.key).title}
              </Link>
            </li>
          ))}
          <li className="mt-1 border-t border-line pt-1">
            <Link href="/help#report" className="flex min-h-9 items-center gap-2 rounded-sm px-2 text-body-sm text-ink-2 hover:bg-sunken hover:text-ink">
              <Lifebuoy size={16} aria-hidden /> {t("footer.reportProblem")}
            </Link>
          </li>
        </ul>
      </div>
    </div>
  );
}
