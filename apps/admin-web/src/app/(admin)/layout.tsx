import { ta } from "@toumun/i18n/admin";
import { cookies } from "next/headers";
import Link from "next/link";
import { AdminBell } from "@/components/admin-bell";
import { CommandPalette } from "@/components/command";
import { GlobalSearch } from "@/components/global-search";
import { Brand, MobileNav, NAV_COOKIE, Sidebar, type NavCounts } from "@/components/nav";
import { RouteFocus } from "@/components/route-focus";
import { StaffProvider } from "@/components/staff";
import { ShortcutsDialog, UserMenu } from "@/components/user-menu";
import { can, SECTIONS, type SectionId, type Staff } from "@/lib/routes";
import { getOverview } from "@/lib/session";
import { getStaff } from "@/lib/staff";

const SECTION_IDS = new Set<string>(SECTIONS.map((s) => s.id));

/** Menu badges, from the overview queues (needs orders.view). Other roles get no badges. */
async function navCounts(staff: Staff): Promise<NavCounts> {
  if (!can(staff, "orders.view")) return {};
  try {
    const { queues } = await getOverview();
    const q = queues as typeof queues & { cancelRequests?: number };
    return {
      orders: q.ordersWaiting,
      cancellations: q.cancelRequests ?? 0,
      products: q.productsNew + q.productEdits,
      sellers: q.sellerApplications,
      promotions: q.promotions,
      refunds: q.refundsPending,
    };
  } catch {
    return {};
  }
}

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const staff = await getStaff();
  const [counts, jar] = await Promise.all([navCounts(staff), cookies()]);
  const initialOpen = (jar.get(NAV_COOKIE)?.value ?? "")
    .split(".")
    .filter((s): s is SectionId => SECTION_IDS.has(s));
  const storeUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

  return (
    <StaffProvider staff={staff}>
      <div className="flex min-h-dvh">
        <Sidebar counts={counts} initialOpen={initialOpen} />
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="backdrop-blur-sm sticky top-0 z-30 border-b border-line bg-surface/95">
            <div className="flex h-14 items-center gap-1 px-2 sm:gap-2 md:gap-4 md:px-6">
              <MobileNav counts={counts} initialOpen={initialOpen} />
              <Link
                href="/"
                className="mr-auto shrink-0 rounded-xs md:mr-0 lg:hidden"
                aria-label={ta("admin.nav.brandHome")}
              >
                <Brand onDark={false} />
              </Link>
              <div className="flex min-w-0 justify-end md:flex-1 md:justify-start">
                <GlobalSearch />
              </div>
              <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
                <AdminBell />
                <UserMenu storeUrl={storeUrl} />
              </div>
            </div>
          </header>
          <main
            id="main"
            tabIndex={-1}
            className="w-full max-w-[100rem] min-w-0 flex-1 px-4 py-5 outline-none md:px-6 md:py-6 xl:px-8"
          >
            {children}
          </main>
        </div>
      </div>
      <RouteFocus />
      <CommandPalette />
      <ShortcutsDialog />
    </StaffProvider>
  );
}
