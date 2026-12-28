import { ta } from "@toumun/i18n/admin";
import Link from "next/link";
import { cn } from "@toumun/ui-web";

export type OwnStorePage = "overview" | "products" | "packing" | "sales";

const ITEMS: { id: OwnStorePage; href: string; label: string }[] = [
  { id: "overview", href: "/own-store", label: ta("admin.ownStore.nav.overview") },
  { id: "products", href: "/own-store/products", label: ta("admin.ownStore.nav.products") },
  { id: "packing", href: "/own-store/packing", label: ta("admin.ownStore.nav.packing") },
  { id: "sales", href: "/own-store/sales", label: ta("admin.ownStore.nav.sales") },
];

/** The own store's pages as a row of tabs under the page header (scrolls sideways on narrow phones). */
export function OwnStoreNav({
  current,
  packingCount,
}: {
  current: OwnStorePage;
  packingCount?: number;
}) {
  return (
    <nav
      aria-label={ta("admin.ownStore.nav.label")}
      className="-mx-4 mb-5 scrollbar-none overflow-x-auto px-4 md:mx-0 md:px-0"
    >
      <ul className="flex min-w-max gap-1 border-b border-line">
        {ITEMS.map((i) => {
          const on = i.id === current;
          return (
            <li key={i.id}>
              <Link
                href={i.href}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "relative inline-flex h-11 items-center gap-2 rounded-t-sm px-3 text-body-sm whitespace-nowrap transition-colors",
                  on
                    ? "font-semibold text-ink after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-navy"
                    : "text-ink-2 hover:bg-sunken/60 hover:text-ink",
                )}
              >
                {i.label}
                {i.id === "packing" && packingCount ? (
                  <span className="num inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-navy px-1.5 text-micro font-semibold text-white">
                    {packingCount.toLocaleString("en-IN")}
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
