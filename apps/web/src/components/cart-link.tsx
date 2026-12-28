"use client";

import Link from "@/components/link";
import { useState } from "react";
import { Handbag } from "@/components/icons";
import { cn } from "@toumun/ui-web";
import { useCart } from "./cart";
import { useT } from "@toumun/i18n/react";

export function CartLink({ onDark = false }: { onDark?: boolean }) {
  const t = useT();
  const { count, ready } = useCart();
  // Bump the badge when the count goes up after the page is ready (not on first read from storage).
  const [seen, setSeen] = useState<number | null>(null);
  const [bumps, setBumps] = useState(0);
  if (ready && seen !== count) {
    if (seen !== null && count > seen) setBumps((b) => b + 1);
    setSeen(count);
  }
  const label =
    ready && count > 0 ? t("web.header.cartWithItems", { count }) : t("nav.cart");
  return (
    <Link
      href="/cart"
      aria-label={label}
      className={cn(
        "relative inline-flex size-11 items-center justify-center rounded-sm md:w-auto md:gap-2 md:px-3",
        onDark ? "text-white hover:bg-white/10" : "text-ink hover:bg-sunken",
      )}
    >
      <Handbag size={22} aria-hidden />
      <span className="hidden text-body-sm font-medium md:inline">{t("nav.cart")}</span>
      {/* Fixed slot so the count never pushes the header around. */}
      <span
        key={bumps}
        aria-hidden="true"
        className={cn(
          bumps > 0 && "badge-bump",
          "absolute top-1 right-0.5 inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1 text-caption leading-none font-semibold tabular-nums transition-opacity duration-150 md:static md:h-5 md:min-w-5",
          onDark ? "bg-white text-navy" : "bg-navy text-white",
          ready && count > 0 ? "opacity-100" : "opacity-0",
        )}
      >
        {count}
      </span>
    </Link>
  );
}
