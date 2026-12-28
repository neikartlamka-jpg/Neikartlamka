"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ChartLineUp,
  ChatCircleText,
  DotsThreeOutline,
  Gear,
  Megaphone,
  Package,
  Question,
  Receipt,
  Scales,
  SquaresFour,
  Stack,
  Storefront,
  UserCircle,
  UsersThree,
  Wallet,
  type Icon,
} from "@phosphor-icons/react";
import { cn } from "@toumun/ui-web";
import { MENU, menuFor, type CountKey } from "@/lib/menu";
import { ts } from "@toumun/i18n/seller";

const ICON: Record<string, Icon> = {
  "/": SquaresFour,
  "/orders": Receipt,
  "/disputes": Scales,
  "/products": Package,
  "/stock": Stack,
  "/payouts": Wallet,
  "/reports": ChartLineUp,
  "/promotions": Megaphone,
  "/reviews": ChatCircleText,
  "/store": Storefront,
  "/settings": Gear,
  "/settings/staff": UsersThree,
  "/account": UserCircle,
  "/help": Question,
  "/more": DotsThreeOutline,
};

interface Item {
  href: string;
  label: string;
}

const BOTTOM: Item[] = [
  { href: "/", label: ts("seller.nav.home") },
  { href: "/orders", label: ts("seller.nav.orders") },
  { href: "/products", label: ts("seller.nav.products") },
  { href: "/payouts", label: ts("seller.nav.payments") },
  { href: "/more", label: ts("seller.nav.more") },
];
const IN_MORE = MENU.flatMap((g) => g.items.map((i) => i.href)).filter(
  (h) => !BOTTOM.some((b) => b.href === h),
);

const matches = (path: string, href: string) =>
  href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`);
/** The most specific menu entry wins, so /settings/staff doesn't also light up Shop settings. */
const ALL_HREFS = MENU.flatMap((g) => g.items.map((i) => i.href));
const isCurrent = (path: string, href: string) =>
  matches(path, href) &&
  !ALL_HREFS.some((h) => h.length > href.length && h.startsWith(href) && matches(path, h));

const COUNT_WORD: Record<CountKey, string> = {
  orders: ts("seller.nav.countNewOrders"),
  stock: ts("seller.nav.countLowStock"),
  products: ts("seller.nav.countNotApproved"),
  reviews: ts("seller.nav.countNoReply"),
  disputes: ts("seller.nav.countDisputes"),
};

export type NavCounts = Partial<Record<CountKey, number>>;

function Count({ n, kind }: { n: number; kind: CountKey }) {
  if (n <= 0) return null;
  return (
    <span
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-caption font-semibold tabular-nums",
        kind === "orders" || kind === "disputes" ? "bg-navy text-white" : "bg-sunken text-ink-2",
      )}
    >
      {n}
      <span className="sr-only"> {COUNT_WORD[kind]}</span>
    </span>
  );
}

export function SideNav({ counts, permissions }: { counts: NavCounts; permissions: string[] }) {
  const path = usePathname();
  return (
    <nav aria-label="Seller Hub" className="flex flex-col gap-4">
      {menuFor(permissions).map((g) => (
        <div key={g.title}>
          <p className="px-3 pb-1 text-caption font-medium text-ink-3">{g.title}</p>
          <ul className="flex flex-col gap-px">
            {g.items.map(({ href, label, count }) => {
              const I = ICON[href] ?? SquaresFour;
              const on = isCurrent(path, href);
              return (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={on ? "page" : undefined}
                    className={cn(
                      "relative flex h-9 items-center gap-3 rounded-xs px-3 text-body-sm transition-colors duration-100",
                      on
                        ? "bg-navy-subtle font-semibold text-navy before:absolute before:inset-y-1.5 before:-left-3 before:w-[3px] before:rounded-r-full before:bg-navy before:content-['']"
                        : "text-ink-2 hover:bg-sunken hover:text-ink",
                    )}
                  >
                    <I size={18} weight={on ? "fill" : "regular"} aria-hidden />
                    <span className="flex-1 truncate">{label}</span>
                    {count ? <Count n={counts[count] ?? 0} kind={count} /> : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function BottomNav({
  newOrders,
  permissions,
}: {
  newOrders: number;
  permissions: string[];
}) {
  const path = usePathname();
  const allowed = new Set(menuFor(permissions).flatMap((g) => g.items.map((i) => i.href)));
  const items = BOTTOM.filter((b) => b.href === "/more" || allowed.has(b.href));
  return (
    <nav
      aria-label="Seller Hub"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <ul
        className="max-w-xl mx-auto grid"
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      >
        {items.map(({ href, label }) => {
          const I = ICON[href] ?? SquaresFour;
          const on =
            href === "/more"
              ? path === "/more" || IN_MORE.some((h) => isCurrent(path, h))
              : isCurrent(path, href);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "relative flex h-15 flex-col items-center justify-center gap-1 text-micro",
                  on ? "font-semibold text-navy" : "text-ink-2",
                )}
              >
                {on ? (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 left-1/2 h-[3px] w-8 -translate-x-1/2 rounded-b-full bg-navy"
                  />
                ) : null}
                <span className="relative">
                  <I size={22} weight={on ? "fill" : "regular"} aria-hidden />
                  {href === "/orders" && newOrders > 0 ? (
                    <span className="absolute -top-1.5 -right-2.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-navy px-1 text-micro font-semibold text-white tabular-nums">
                      {newOrders}
                      <span className="sr-only"> {ts("seller.nav.new")}</span>
                    </span>
                  ) : null}
                </span>
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
