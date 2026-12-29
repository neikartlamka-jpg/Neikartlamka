import Link from "@/components/link";
import { Package, Storefront } from "@phosphor-icons/react/ssr";
import { SelvedgeStripe } from "@toumun/ui-web";
import { api } from "@/lib/api";
import { getPlace } from "@/lib/location";
import { getT } from "@/lib/prefs";
import { getMe } from "@/lib/session";
import { CartLink } from "./cart-link";
import { AccountMenu, NotificationBell } from "./header-account";
import { LocationPicker } from "./location-picker";
import { MegaMenu } from "./mega-menu";
import { SearchBox } from "./search-box";
import { Logo } from "./wordmark";

/**
 * A woven selvedge edge, then the navy bar (name, deliver-to, search, you, orders, cart) over a white
 * aisle bar. Phones: the brand row scrolls away; the navy search row stays pinned; a thin deliver-to
 * strip follows. The pinned part keeps still during page transitions and casts a shadow once scrolled.
 */
export async function Header() {
  const [place, localities, tree, me, t] = await Promise.all([
    getPlace(),
    api.location.localities({}).catch(() => []),
    api.catalog.categories({}).catch(() => []),
    getMe(),
    getT(),
  ]);
  const firstName = me?.name ? me.name.split(" ")[0]! : null;

  return (
    <>
      {/* Phones and tablets */}
      <SelvedgeStripe height={4} className="lg:hidden" />
      <div className="bg-navy lg:hidden">
        <div className="container-page flex h-13 items-center gap-1">
          <Link
            href="/"
            aria-label={t("nav.homeLink")}
            className="mr-auto -ml-1 inline-flex h-11 items-center rounded-sm px-1"
          >
            <Logo className="h-8" sizes="88px" />
          </Link>
          {/* No account button here: the bottom bar's Account tab shows at the same widths (both lg:hidden). */}
          <NotificationBell signedIn={!!me} />
          <CartLink onDark />
        </div>
      </div>
      <div
        className="header-shadow sticky top-0 z-40 -mt-px bg-navy pt-px pb-2.5 lg:hidden"
        style={{ viewTransitionName: "site-header" }}
      >
        <div className="container-page">
          {/* No Suspense around the search box: every page is rendered per request (the layout reads
              cookies), so useSearchParams doesn't suspend, and a boundary here only let React stream
              the box after the shell. Its placeholder is often the phone LCP, so it belongs in the shell. */}
          <SearchBox onDark signedIn={Boolean(me)} />
        </div>
      </div>
      <div className="border-b border-line bg-navy-subtle lg:hidden">
        <div className="container-page">
          <LocationPicker
            current={place.label}
            pincode={place.pincode}
            localities={localities}
            variant="strip"
          />
        </div>
      </div>

      {/* Desktop */}
      <SelvedgeStripe height={4} className="hidden lg:block" />
      <header
        className="header-shadow sticky top-0 z-40 hidden lg:block"
        style={{ viewTransitionName: "site-header" }}
      >
        <div className="bg-navy">
          <div className="container-page flex h-16 items-center gap-3 xl:gap-5">
            <Link
              href="/"
              className="-ml-2 inline-flex h-12 shrink-0 items-center rounded-sm px-2 hover:bg-white/10"
              aria-label={t("nav.homeLink")}
            >
              <Logo className="h-10" />
            </Link>
            <div className="max-w-56 min-w-0 shrink-0">
              <LocationPicker
                current={place.label}
                pincode={place.pincode}
                localities={localities}
                variant="dark"
              />
            </div>
            <SearchBox onDark signedIn={Boolean(me)} className="min-w-0 flex-1" />
            <nav aria-label={t("nav.account")} className="flex shrink-0 items-center gap-0.5">
              <AccountMenu firstName={firstName} fullName={me?.name ?? null} />
              <Link
                href="/orders"
                className="inline-flex h-11 items-center gap-1.5 rounded-sm px-2.5 text-body-sm font-medium text-white hover:bg-white/10"
              >
                <Package size={20} aria-hidden /> {t("nav.orders")}
              </Link>
              <NotificationBell signedIn={!!me} />
              <CartLink onDark />
            </nav>
          </div>
        </div>
        <div className="border-b border-line bg-surface">
          <nav
            aria-label={t("web.header.departments")}
            className="container-page relative flex h-11 items-center gap-1"
          >
            <ul className="flex min-w-0 scrollbar-none items-center overflow-x-auto">
              {tree.map((c, i) => (
                <li key={c.id} className={i >= 6 ? "hidden shrink-0 xl:block" : "shrink-0"}>
                  <Link
                    href={c.href}
                    className="inline-flex h-9 items-center rounded-sm px-2.5 text-body-sm text-ink-2 transition-colors hover:bg-sunken hover:text-ink"
                  >
                    {c.name}
                  </Link>
                </li>
              ))}
            </ul>
            <MegaMenu tree={tree}>
              {t("web.header.more")}
              <span className="sr-only"> {t("web.header.moreCategories")}</span>
            </MegaMenu>
            <span className="flex-1" />
            <Link
              href="/shops"
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-sm px-2.5 text-body-sm font-medium text-ink hover:bg-sunken"
            >
              <Storefront size={16} aria-hidden className="hidden xl:block" />{" "}
              {t("web.header.allShops")}
            </Link>
            <Link
              href="/sell"
              className="inline-flex h-9 shrink-0 items-center rounded-sm px-2.5 text-body-sm font-medium text-navy hover:bg-navy-subtle"
            >
              {t("web.header.sell")}
            </Link>
          </nav>
        </div>
      </header>
    </>
  );
}
