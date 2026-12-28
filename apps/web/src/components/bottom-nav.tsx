"use client";

import Link from "@/components/link";
import { usePathname } from "next/navigation";
import {
  Handbag,
  House,
  MagnifyingGlass,
  SquaresFour,
  User,
  type Icon,
} from "@/components/icons";
import { cn } from "@toumun/ui-web";
import { useCart } from "./cart";
import type { MessageKey } from "@toumun/i18n";
import { useT } from "@toumun/i18n/react";

const items: {
  href: string;
  label: MessageKey;
  icon: Icon<"regular" | "fill">;
  match: (p: string) => boolean;
}[] = [
  { href: "/", label: "nav.home", icon: House, match: (p) => p === "/" },
  {
    href: "/categories",
    label: "nav.categories",
    icon: SquaresFour,
    match: (p) => p.startsWith("/categories") || p.startsWith("/c/"),
  },
  {
    href: "/search",
    label: "nav.search",
    icon: MagnifyingGlass,
    match: (p) => p.startsWith("/search"),
  },
  { href: "/cart", label: "nav.cart", icon: Handbag, match: (p) => p.startsWith("/cart") },
  { href: "/account", label: "nav.account", icon: User, match: (p) => p.startsWith("/account") },
];

/** Phone and tablet tab bar: five top-level places, icon + label, safe-area aware. */
export function BottomNav() {
  const path = usePathname();
  const t = useT();
  const { count, ready } = useCart();
  return (
    <nav
      aria-label={t("nav.main")}
      style={{ viewTransitionName: "site-tabs" }}
      className="backdrop-blur fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <ul className="max-w-xl mx-auto grid h-16 grid-cols-5">
        {items.map(({ href, label, icon: Icon, match }) => {
          const active = match(path);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative flex h-full flex-col items-center justify-center gap-1 text-micro font-medium transition-colors",
                  active ? "text-ink" : "text-ink-3 hover:text-ink",
                )}
              >
                <span className="relative">
                  <Icon size={24} weight={active ? "fill" : "regular"} aria-hidden />
                  {href === "/cart" && ready && count > 0 ? (
                    <span className="absolute -top-1.5 -right-2.5 inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-navy px-1 text-micro font-semibold text-white tabular-nums">
                      {count}
                    </span>
                  ) : null}
                </span>
                {t(label)}
                {href === "/cart" && ready && count > 0 ? (
                  <span className="sr-only">{`, ${t("nav.cartItems", { count })}`}</span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
