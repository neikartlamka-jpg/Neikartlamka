import { ta, type AdminKey } from "@toumun/i18n/admin";
import Link from "next/link";
import { cn } from "@toumun/ui-web";

/**
 * The Money sub-pages (phase2plan.md 4.8). Server component. Scrolls sideways inside itself on phones (never the
 * page), with the current page marked for screen readers.
 */
export const MONEY_PAGES = [
  { id: "overview", href: "/money" },
  { id: "collections", href: "/money/collections" },
  { id: "refunds", href: "/money/refunds" },
  { id: "payouts", href: "/money/payouts" },
  { id: "adjustments", href: "/money/adjustments" },
  { id: "commission", href: "/money/commission" },
  { id: "ledger", href: "/money/ledger" },
  { id: "reconciliation", href: "/money/reconciliation" },
  { id: "cod", href: "/money/cod" },
  { id: "tax", href: "/money/tax" },
] as const;
export type MoneyPage = (typeof MONEY_PAGES)[number]["id"];

export function MoneyNav({ current }: { current: MoneyPage }) {
  return (
    <nav
      aria-label={ta("admin.money.nav.label")}
      className="-mx-4 mb-5 scrollbar-none overflow-x-auto px-4 md:mx-0 md:px-0"
    >
      <ul className="flex min-w-max gap-1 border-b border-line">
        {MONEY_PAGES.map((p) => {
          const on = p.id === current;
          return (
            <li key={p.id}>
              <Link
                href={p.href}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "relative inline-flex h-11 items-center rounded-t-sm px-3 text-body-sm whitespace-nowrap transition-colors",
                  on
                    ? "font-semibold text-ink after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-navy"
                    : "text-ink-2 hover:bg-sunken/60 hover:text-ink",
                )}
              >
                {ta(`admin.money.nav.${p.id}` as AdminKey)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
