/** The client's seller menu (SELLER DASHBOARD.docx), grouped the way a seller's day runs. Plain data, usable on server and client. */
import type { SellerPermission } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";

export type CountKey = "orders" | "stock" | "products" | "reviews" | "disputes";

export interface MenuItem {
  href: string;
  label: string;
  /** What this page is for, shown on the "More" page. */
  hint: string;
  count?: CountKey;
  /** Staff roles without this permission don't see the item (packages/contracts/src/staff.ts). */
  perm?: SellerPermission;
}

export const MENU: { title: string; items: MenuItem[] }[] = [
  {
    title: ts("seller.nav.groupSell"),
    items: [
      { href: "/", label: ts("seller.nav.dashboard"), hint: ts("seller.nav.dashboardHint") },
      {
        href: "/orders",
        label: ts("seller.nav.orders"),
        hint: ts("seller.nav.ordersHint"),
        count: "orders",
        perm: "orders",
      },
      {
        href: "/disputes",
        label: ts("seller.nav.disputes"),
        hint: ts("seller.nav.disputesHint"),
        count: "disputes",
      },
      {
        href: "/products",
        label: ts("seller.nav.products"),
        hint: ts("seller.nav.productsHint"),
        count: "products",
        perm: "catalog",
      },
      {
        href: "/stock",
        label: ts("seller.nav.stock"),
        hint: ts("seller.nav.stockHint"),
        count: "stock",
        perm: "catalog",
      },
    ],
  },
  {
    title: ts("seller.nav.groupMoney"),
    items: [
      { href: "/payouts", label: ts("seller.nav.payments"), hint: ts("seller.nav.paymentsHint"), perm: "payouts" },
      { href: "/reports", label: ts("seller.nav.reports"), hint: ts("seller.nav.reportsHint"), perm: "reports" },
    ],
  },
  {
    title: ts("seller.nav.groupGrow"),
    items: [
      {
        href: "/promotions",
        label: ts("seller.nav.promotions"),
        hint: ts("seller.nav.promotionsHint"),
        perm: "catalog",
      },
      {
        href: "/reviews",
        label: ts("seller.nav.reviews"),
        hint: ts("seller.nav.reviewsHint"),
        count: "reviews",
        perm: "catalog",
      },
    ],
  },
  {
    title: ts("seller.nav.groupShop"),
    items: [
      {
        href: "/store",
        label: ts("seller.nav.shopPage"),
        hint: ts("seller.nav.shopPageHint"),
        perm: "settings",
      },
      {
        href: "/settings",
        label: ts("seller.nav.shopSettings"),
        hint: ts("seller.nav.shopSettingsHint"),
        perm: "settings",
      },
      {
        href: "/settings/staff",
        label: ts("seller.nav.staff"),
        hint: ts("seller.nav.staffHint"),
        perm: "staff",
      },
      {
        href: "/account",
        label: ts("seller.nav.account"),
        hint: ts("seller.nav.accountHint"),
      },
      { href: "/help", label: ts("seller.nav.help"), hint: ts("seller.nav.helpHint") },
    ],
  },
];

/** The menu with only the items this member's role can open. */
export const menuFor = (permissions: readonly string[]) =>
  MENU.map((g) => ({
    ...g,
    items: g.items.filter((i) => !i.perm || permissions.includes(i.perm)),
  })).filter((g) => g.items.length > 0);

/** Product list column layout (xl and up, where the name column still has room), shared by the header row and each product row. */
export const PRODUCT_COLS =
  "xl:grid xl:grid-cols-[minmax(0,1fr)_8.5rem_6.5rem_6.5rem_3.5rem_14.5rem] xl:items-center xl:gap-x-3";
