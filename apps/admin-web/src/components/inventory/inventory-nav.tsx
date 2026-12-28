import { ta, type AdminKey } from "@toumun/i18n/admin";
import Link from "next/link";
import { cn } from "@toumun/ui-web";

/**
 * The Inventory & warehouse sub-pages (phase2plan.md 4.19). Server component. Scrolls sideways inside itself on
 * phones (never the page), with the current page marked for screen readers.
 */
export const INVENTORY_PAGES = [
  { id: "stock", href: "/inventory" },
  { id: "stockIn", href: "/inventory/stock-in" },
  { id: "adjustments", href: "/inventory/adjustments" },
  { id: "transfers", href: "/inventory/transfers" },
  { id: "counts", href: "/inventory/counts" },
  { id: "suppliers", href: "/inventory/suppliers" },
  { id: "history", href: "/inventory/history" },
  { id: "locations", href: "/inventory/locations" },
  { id: "sellers", href: "/inventory/sellers" },
] as const;
export type InventoryPage = (typeof INVENTORY_PAGES)[number]["id"];

export function InventoryNav({ current }: { current: InventoryPage }) {
  return (
    <nav
      aria-label={ta("admin.inventory.nav.label")}
      className="-mx-4 mb-5 scrollbar-none overflow-x-auto px-4 md:mx-0 md:px-0"
    >
      <ul className="flex min-w-max gap-1 border-b border-line">
        {INVENTORY_PAGES.map((p) => {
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
                {ta(`admin.inventory.nav.${p.id}` as AdminKey)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
