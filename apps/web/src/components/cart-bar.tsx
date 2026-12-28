"use client";

import Link from "@/components/link";
import { usePathname } from "next/navigation";
import { CaretRight } from "@/components/icons";
import { formatINR } from "@toumun/utils/money";
import { useT } from "@toumun/i18n/react";
import { useCart } from "./cart";

/**
 * Floating "view cart" bar on phones once something is in the cart. Reserves its own space.
 * Not on the cart itself, account pages, or the product page (which has its own buy bar).
 */
const HIDE = ["/cart", "/checkout", "/account", "/orders", "/p/"];
export function CartBar() {
  const t = useT();
  const path = usePathname();
  const { lines, count, ready } = useCart();
  if (!ready || count === 0 || HIDE.some((h) => path.startsWith(h))) return null;
  const total = lines.reduce((n, l) => n + l.pricePaise * l.qty, 0);
  const shops = new Set(lines.map((l) => l.storeSlug)).size;
  return (
    <>
      <div aria-hidden="true" className="h-18 lg:hidden" />
      <div
        className="bar-enter fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-40 px-3 pb-2 lg:hidden"
        style={{ viewTransitionName: "site-cartbar" }}
      >
        <Link
          href="/cart"
          className="mx-auto flex h-14 max-w-xl items-center justify-between gap-3 rounded-md bg-navy px-4 text-white shadow-e2 transition-[background-color,transform] duration-100 hover:bg-navy-pressed active:scale-[0.98]"
        >
          <span className="flex flex-col leading-tight">
            <span className="text-body-sm font-semibold tabular-nums">
              {t("web.chrome.cartBarSummary", { count, total: formatINR(total) })}
            </span>
            <span className="text-caption text-white/80">{shops === 1 ? lines[0]!.storeName : t("web.chrome.cartBarShops", { count: shops })}</span>
          </span>
          <span className="inline-flex items-center gap-1 text-body-sm font-semibold">
            {t("web.chrome.viewCart")} <CaretRight size={16} weight="bold" aria-hidden />
          </span>
        </Link>
      </div>
    </>
  );
}
