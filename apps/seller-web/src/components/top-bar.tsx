"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  ArrowSquareOut,
  Bell,
  CaretDown,
  ChatCircleText,
  Gear,
  MagnifyingGlass,
  Package,
  Question,
  Receipt,
  Scales,
  Stack,
  UserCircle,
  WarningCircle,
} from "@phosphor-icons/react";
import { cn } from "@toumun/ui-web";
import { NOTIFICATIONS_CHANGED } from "@/components/notification-list";
import { SignOutButton } from "@/components/sign-out";
import { clientApi } from "@/lib/client-api";
import { ts } from "@toumun/i18n/seller";

/** A button that opens a panel below it. Closes on Escape, outside click and navigation. */
function Dropdown({
  label,
  button,
  children,
  align = "right",
  width = "w-80",
}: {
  label: string;
  button: ReactNode;
  children: ReactNode;
  align?: "left" | "right";
  width?: string;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const path = usePathname();
  const [lastPath, setLastPath] = useState(path);
  if (path !== lastPath) {
    setLastPath(path);
    setOpen(false);
  }
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        box.current?.querySelector<HTMLButtonElement>("button")?.focus();
      }
    };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "inline-flex h-10 items-center gap-1.5 rounded-sm px-2 text-ink-2 transition-colors duration-100 hover:bg-sunken hover:text-ink max-[359px]:px-1.5",
          open && "bg-sunken text-ink",
        )}
      >
        {button}
      </button>
      <div
        id={id}
        hidden={!open}
        className={cn(
          "absolute top-full z-40 mt-1.5 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-sm border border-line bg-surface shadow-e2",
          align === "right" ? "right-0" : "left-0",
          width,
        )}
      >
        {children}
      </div>
    </div>
  );
}

export interface Alert {
  href: string;
  text: string;
  kind: "orders" | "pack" | "stock" | "products" | "reviews" | "disputes";
}

const ALERT_ICON = {
  orders: Receipt,
  pack: Package,
  stock: Stack,
  products: WarningCircle,
  reviews: ChatCircleText,
  disputes: Scales,
} as const;

/** Unread in-app notifications, refreshed every minute, on focus, and when the list page marks some read. */
function useUnread() {
  const [unread, setUnread] = useState(0);
  const refresh = useCallback(async () => {
    try {
      setUnread((await clientApi.notifications.unreadCount({})).unread);
    } catch {
      /* offline or signed out: keep the last count */
    }
  }, []);
  useEffect(() => {
    const first = setTimeout(refresh, 0);
    const t = setInterval(refresh, 60_000);
    const onChange = () => void refresh();
    window.addEventListener("focus", onChange);
    window.addEventListener(NOTIFICATIONS_CHANGED, onChange);
    return () => {
      clearTimeout(first);
      clearInterval(t);
      window.removeEventListener("focus", onChange);
      window.removeEventListener(NOTIFICATIONS_CHANGED, onChange);
    };
  }, [refresh]);
  return unread;
}

export function Notifications({ alerts }: { alerts: Alert[] }) {
  const n = alerts.length;
  const unread = useUnread();
  const label = [
    ts("seller.shell.notifications"),
    // Same text as the badge ("99+") so the visible text is part of the button's name.
    unread ? ts("seller.shell.unreadCount", { count: unread > 99 ? "99+" : unread }) : null,
    n ? ts("seller.shell.needAttentionCount", { count: n }) : null,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <Dropdown
      label={label}
      button={
        <span className="relative">
          <Bell size={20} aria-hidden />
          {unread ? (
            <span
              aria-hidden="true"
              className="absolute -top-1.5 -right-2 inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full border-2 border-surface bg-danger px-1 text-caption leading-none font-semibold text-white tabular-nums"
            >
              {unread > 99 ? "99+" : unread}
            </span>
          ) : n ? (
            <span className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full border-2 border-surface bg-danger" />
          ) : null}
        </span>
      }
    >
      <p className="border-b border-line px-4 py-3 text-body-sm font-semibold text-ink">
        {ts("seller.shell.needsAttention")}
      </p>
      {n === 0 ? (
        <p className="px-4 py-6 text-center text-body-sm text-ink-2">
          {ts("seller.shell.allCaughtUp")}
        </p>
      ) : (
        <ul className="max-h-80 divide-y divide-line overflow-y-auto">
          {alerts.map((a) => {
            const I = ALERT_ICON[a.kind];
            return (
              <li key={a.kind}>
                <Link
                  href={a.href}
                  className="flex min-h-12 items-center gap-3 px-4 py-2.5 text-body-sm text-ink hover:bg-canvas"
                >
                  <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-navy-subtle text-navy">
                    <I size={16} aria-hidden />
                  </span>
                  {a.text}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <Link
        href="/notifications"
        className="flex h-11 items-center justify-between gap-3 border-t border-line px-4 text-body-sm font-medium text-navy hover:bg-canvas"
      >
        {ts("seller.shell.allNotifications")}
        {unread ? (
          <span className="font-normal text-caption text-ink-3 tabular-nums">
            {ts("seller.shell.unreadCount", { count: unread })}
          </span>
        ) : null}
      </Link>
    </Dropdown>
  );
}

export function AccountMenu({
  name,
  phone,
  shopUrl,
  permissions,
}: {
  name: string;
  phone: string;
  shopUrl: string;
  /** The member's permissions: staff don't see Account (bank details) or settings their role can't open. */
  permissions: string[];
}) {
  const initial = name.trim().charAt(0).toUpperCase() || "S";
  const link =
    "flex h-10 items-center gap-3 px-4 text-body-sm text-ink-2 hover:bg-canvas hover:text-ink";
  return (
    <Dropdown
      label={ts("seller.shell.accountMenu")}
      width="w-64"
      button={
        <>
          {/* Decorative initial: the button's name is "Account menu" (axe label-content-name-mismatch otherwise). */}
          <span
            aria-hidden="true"
            className="inline-flex size-8 items-center justify-center rounded-full bg-navy text-body-sm font-semibold text-white"
          >
            {initial}
          </span>
          <CaretDown size={12} weight="bold" aria-hidden className="hidden sm:block" />
        </>
      }
    >
      <div className="border-b border-line px-4 py-3">
        <p className="truncate text-body-sm font-semibold text-ink">{name}</p>
        <p className="text-caption text-ink-3 tabular-nums">{phone}</p>
      </div>
      <ul className="py-1">
        {permissions.includes("payouts") ? (
          <li>
            <Link href="/account" className={link}>
              <UserCircle size={18} aria-hidden /> {ts("seller.nav.account")}
            </Link>
          </li>
        ) : null}
        {permissions.includes("settings") ? (
          <li>
            <Link href="/settings" className={link}>
              <Gear size={18} aria-hidden /> {ts("seller.nav.shopSettings")}
            </Link>
          </li>
        ) : null}
        <li>
          <a href={shopUrl} target="_blank" rel="noreferrer" className={link}>
            <ArrowSquareOut size={18} aria-hidden /> {ts("seller.shell.seeMyShopPage")}
            <span className="sr-only"> {ts("seller.common.opensInNewTab")}</span>
          </a>
        </li>
        <li>
          <Link href="/help" className={link}>
            <Question size={18} aria-hidden /> {ts("seller.nav.help")}
          </Link>
        </li>
      </ul>
      <div className="border-t border-line p-1">
        <SignOutButton className="flex h-10 w-full items-center gap-3 rounded-xs px-3 text-body-sm text-ink-2 hover:bg-canvas hover:text-ink disabled:opacity-50" />
      </div>
    </Dropdown>
  );
}

/**
 * The one search box in the hub. On the Orders page it filters the open tab in place
 * (keeping the tab); everywhere else it searches orders and products together.
 */
export function HubSearch({
  className,
  id = "hub-q",
  defaultValue,
}: {
  className?: string;
  id?: string;
  defaultValue?: string;
}) {
  const path = usePathname();
  const params = useSearchParams();
  const onOrders = path === "/orders";
  const tab = onOrders ? params.get("tab") : null;
  const value = defaultValue ?? (onOrders || path === "/search" ? (params.get("q") ?? "") : "");
  return (
    <form
      role="search"
      action={onOrders ? "/orders" : "/search"}
      className={cn("relative", className)}
    >
      {tab ? <input type="hidden" name="tab" value={tab} /> : null}
      <label htmlFor={id} className="sr-only">
        {onOrders ? ts("seller.shell.filterTheseOrders") : ts("seller.shell.searchOrdersProducts")}
      </label>
      <MagnifyingGlass
        size={18}
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3"
      />
      <input
        // Re-mount when the page changes so the box shows the query of the page you are on.
        key={`${path}?${value}`}
        id={id}
        defaultValue={value}
        name="q"
        type="search"
        required={!onOrders}
        minLength={onOrders ? undefined : 2}
        maxLength={80}
        autoComplete="off"
        placeholder={
          onOrders ? ts("seller.shell.filterOrdersPlaceholder") : ts("seller.shell.searchPlaceholder")
        }
        className="h-10 w-full rounded-sm border border-line bg-canvas pr-3 pl-10 text-body-sm text-ink transition-[border-color,background-color] duration-150 placeholder:text-ink-3 focus:border-navy focus:bg-surface focus:outline-2 focus:outline-offset-0 focus:outline-navy/20"
      />
    </form>
  );
}
