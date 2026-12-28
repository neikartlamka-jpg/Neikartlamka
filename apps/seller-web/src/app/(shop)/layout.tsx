import Link from "next/link";
import { MagnifyingGlass } from "@phosphor-icons/react/ssr";
import { SelvedgeStripe } from "@toumun/ui-web";
import { OpenToggle } from "@/components/open-toggle";
import { OrderAlerts } from "@/components/order-alerts";
import { PasskeyOfferCard } from "@/components/passkey";
import { BottomNav, SideNav } from "@/components/shop-nav";
import { AccountMenu, HubSearch, Notifications, type Alert } from "@/components/top-bar";
import { Wordmark } from "@/components/wordmark";
import { getDisputesWaiting, getShopHome, requireShop } from "@/lib/session";
import { ts } from "@toumun/i18n/seller";

const SHOP_SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

export default async function ShopLayout({ children }: { children: React.ReactNode }) {
  await requireShop();
  const [home, disputesWaiting] = await Promise.all([getShopHome(), getDisputesWaiting()]);
  const can = (p: string) => home.me.permissions.includes(p as never);
  const { counts, attention } = home;
  const alerts: Alert[] = [];
  if (counts.new && can("orders"))
    alerts.push({
      kind: "orders",
      href: "/orders",
      text: ts("seller.shell.alertNewOrders", { count: counts.new }),
    });
  if (disputesWaiting)
    alerts.push({
      kind: "disputes",
      href: "/disputes",
      text: ts("seller.shell.alertDisputes", { count: disputesWaiting }),
    });
  if (counts.preparing && can("orders"))
    alerts.push({
      kind: "pack",
      href: "/orders?tab=preparing",
      text: ts("seller.shell.alertToPack", { count: counts.preparing }),
    });
  if (home.lowStock && can("catalog"))
    alerts.push({
      kind: "stock",
      href: "/stock?filter=low",
      text: ts("seller.shell.alertLowStock", { count: home.lowStock }),
    });
  if (attention.notApproved && can("catalog"))
    alerts.push({
      kind: "products",
      href: "/products",
      text: ts("seller.shell.alertNotApproved", { count: attention.notApproved }),
    });
  if (attention.unansweredReviews && can("catalog"))
    alerts.push({
      kind: "reviews",
      href: "/reviews?show=unanswered",
      text: ts("seller.shell.alertNoReply", { count: attention.unansweredReviews }),
    });
  const shopUrl = `${SHOP_SITE}/s/${home.store.slug}`;

  return (
    <div className="flex min-h-dvh flex-col pb-[calc(3.75rem+env(safe-area-inset-bottom))] lg:pb-0">
      {/* One brand stripe across the full width, above the sidebar and the top bar. */}
      <SelvedgeStripe />
      <div className="flex flex-1">
        {/* Left navigation, desktop */}
        <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-line bg-surface lg:flex">
          <div className="flex h-14 items-center px-5">
            <Link href="/" className="rounded-xs">
              <Wordmark />
              <span className="sr-only">{ts("seller.shell.dashboardSr")}</span>
            </Link>
          </div>
          <div className="mx-3 mb-3 rounded-sm border border-line px-3 py-2.5">
            <p className="truncate text-body-sm font-semibold text-ink">{home.store.name}</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-caption text-ink-3">
              <span
                aria-hidden="true"
                className={
                  home.store.isOpen
                    ? "size-2 rounded-full bg-success"
                    : "size-2 rounded-full bg-control"
                }
              />
              {home.store.isOpen ? ts("seller.shell.openTakingOrders") : ts("seller.shell.closedForNow")}
            </p>
          </div>
          <div className="flex-1 overflow-y-auto px-3 pb-4">
            <SideNav
              permissions={home.me.permissions}
              counts={{
                orders: counts.new,
                stock: home.lowStock,
                products: attention.notApproved,
                reviews: attention.unansweredReviews,
                disputes: disputesWaiting,
              }}
            />
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="backdrop-blur-sm sticky top-0 z-30 border-b border-line bg-surface/95">
            <div className="flex h-14 items-center gap-2 px-3 md:gap-3 md:px-6">
              <Link href="/" className="shrink-0 rounded-xs lg:hidden">
                <Wordmark hub={false} />
                <span className="sr-only"> {ts("seller.shell.hubDashboardSr")}</span>
              </Link>
              <HubSearch className="max-w-xl hidden flex-1 md:block" />
              <div className="ml-auto flex items-center gap-1 md:gap-2">
                {can("settings") ? <OpenToggle isOpen={home.store.isOpen} /> : null}
                <span aria-hidden="true" className="mx-1 hidden h-6 w-px bg-line md:block" />
                <Link
                  href="/search"
                  aria-label={ts("seller.shell.searchOrdersProducts")}
                  className="inline-flex size-10 items-center justify-center rounded-sm text-ink-2 hover:bg-sunken max-[359px]:size-9 md:hidden"
                >
                  <MagnifyingGlass size={20} aria-hidden />
                </Link>
                {can("orders") ? <OrderAlerts initialNew={counts.new} /> : null}
                <Notifications alerts={alerts} />
                <AccountMenu
                  name={home.seller.displayName}
                  phone={home.store.phone}
                  shopUrl={shopUrl}
                  permissions={home.me.permissions}
                />
              </div>
            </div>
          </header>
          <main id="main" className="w-full max-w-[88rem] flex-1 px-4 py-5 md:px-6 md:py-6 xl:px-8">
            {children}
          </main>
        </div>
      </div>
      <BottomNav newOrders={counts.new} permissions={home.me.permissions} />
      <PasskeyOfferCard />
    </div>
  );
}
