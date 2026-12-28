import { ta } from "@toumun/i18n/admin";

/**
 * THE route map of the admin panel (phase2plan.md 2.1): 8 main sections, their sub-pages, and the permission
 * each page needs. The sidebar, the phone menu, the command palette, quick actions and permission checks all
 * read from here, so a page added here shows up everywhere at once.
 *
 * For module pages:
 *   - Page title + the one-line description under it: `routeTitle("payouts")`, `routeDescription("payouts")`
 *     (or `<PageHeader {...routeHeader("payouts")} />`).
 *   - Hide an action the staff member can't use: `can(staff, "money.manage")` on the server, or `useCan()` /
 *     `<Can perm="money.manage">` in client components (components/staff.tsx). The API is the real gate.
 *   - Keys under `admin.route.<id>.title` / `.desc` live in packages/i18n/src/messages/admin/shell.ts.
 */

/** Every permission the API knows (packages/auth). Defaults deny. */
export const PERMISSIONS = [
  "orders.view",
  "orders.manage",
  "refunds.create",
  "refunds.approve",
  "care.manage",
  "customers.view",
  "customers.manage",
  "sellers.view",
  "sellers.review",
  "catalog.manage",
  "inventory.manage",
  "commission.view",
  "commission.manage",
  "money.view",
  "money.manage",
  "marketing.manage",
  "delivery.manage",
  "notifications.manage",
  "reports.view",
  "exports.create",
  "pii.reveal",
  "settings.manage",
  "staff.manage",
  "audit.view",
  "system.view",
  "approvals.decide",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Icon names, mapped to Phosphor icons in components/route-icon.tsx (keeps this file server-safe). */
export type RouteIcon =
  "dashboard" | "orders" | "products" | "sellers" | "customers" | "money" | "marketing" | "reports";

/** Live counts the shell knows today (nav badges). */
export type CountKey =
  "orders" | "products" | "sellers" | "promotions" | "refunds" | "cancellations";

export type RouteId =
  | "dashboard"
  | "orders"
  | "cancellations"
  | "returns"
  | "refunds"
  | "deliveryLive"
  | "onTime"
  | "shipments"
  | "products"
  | "productApprovals"
  | "catalogue"
  | "brands"
  | "prohibited"
  | "ownStore"
  | "inventory"
  | "sellers"
  | "sellerApprovals"
  | "sellerNew"
  | "commission"
  | "customers"
  | "support"
  | "grievances"
  | "disputes"
  | "reviews"
  | "dataRequests"
  | "money"
  | "collections"
  | "moneyRefunds"
  | "payouts"
  | "adjustments"
  | "commissionEarned"
  | "ledger"
  | "reconciliation"
  | "cod"
  | "tax"
  | "coupons"
  | "promotions"
  | "offers"
  | "ads"
  | "homepage"
  | "banners"
  | "websiteCollections"
  | "pages"
  | "help"
  | "notifications"
  | "reports"
  | "sales"
  | "delivery"
  | "riders"
  | "staff"
  | "approvals"
  | "audit"
  | "settings"
  | "system";

export interface AdminRoute {
  id: RouteId;
  href: string;
  /** Needed to see the page (and its menu item). Undefined = every staff member. */
  perm?: Permission;
  count?: CountKey;
  /** In the route map (palette, permissions) but not its own menu item: highlights `parent` instead. */
  hidden?: boolean;
  parent?: RouteId;
  /** Extra words people might type in the command palette. */
  keywords?: string;
}

export type SectionId =
  "dashboard" | "orders" | "products" | "sellers" | "customers" | "money" | "marketing" | "reports";

export interface AdminSection {
  id: SectionId;
  icon: RouteIcon;
  routes: AdminRoute[];
}

export const SECTIONS: AdminSection[] = [
  {
    id: "dashboard",
    icon: "dashboard",
    routes: [{ id: "dashboard", href: "/", keywords: "home overview today" }],
  },
  {
    id: "orders",
    icon: "orders",
    routes: [
      { id: "orders", href: "/orders", perm: "orders.view", count: "orders" },
      {
        id: "cancellations",
        href: "/orders/cancellations",
        perm: "orders.view",
        count: "cancellations",
        keywords: "cancel request",
      },
      { id: "returns", href: "/returns", perm: "orders.view", keywords: "return pickup" },
      { id: "refunds", href: "/refunds", perm: "refunds.create", count: "refunds" },
      {
        id: "deliveryLive",
        href: "/delivery/live",
        perm: "orders.view",
        keywords: "1 hour express clock",
      },
      { id: "onTime", href: "/on-time", perm: "orders.view", keywords: "late sla" },
      {
        id: "shipments",
        href: "/delivery/shipments",
        perm: "delivery.manage",
        keywords: "courier shipping awb tracking",
      },
    ],
  },
  {
    id: "products",
    icon: "products",
    routes: [
      { id: "products", href: "/products", perm: "catalog.manage", keywords: "catalogue items" },
      {
        id: "productApprovals",
        href: "/products/approvals",
        perm: "catalog.manage",
        count: "products",
        keywords: "review new edits",
      },
      {
        id: "catalogue",
        href: "/catalogue",
        perm: "catalog.manage",
        keywords: "category attribute",
      },
      { id: "brands", href: "/catalogue/brands", perm: "catalog.manage" },
      {
        id: "prohibited",
        href: "/catalogue/prohibited",
        perm: "catalog.manage",
        keywords: "banned",
      },
      { id: "ownStore", href: "/own-store", perm: "catalog.manage", keywords: "first party" },
      {
        id: "inventory",
        href: "/inventory",
        perm: "inventory.manage",
        keywords: "stock warehouse supplier purchase",
      },
    ],
  },
  {
    id: "sellers",
    icon: "sellers",
    routes: [
      { id: "sellers", href: "/sellers", perm: "sellers.view", keywords: "shops stores" },
      {
        id: "sellerApprovals",
        href: "/sellers/approvals",
        perm: "sellers.review",
        count: "sellers",
        keywords: "kyc applications",
      },
      {
        id: "sellerNew",
        href: "/sellers/new",
        perm: "sellers.review",
        keywords: "onboard add shop",
      },
      { id: "commission", href: "/commission", perm: "commission.view", keywords: "fee rate" },
    ],
  },
  {
    id: "customers",
    icon: "customers",
    routes: [
      { id: "customers", href: "/customers", perm: "customers.view", keywords: "buyers users" },
      { id: "support", href: "/support", perm: "care.manage", keywords: "tickets help chat" },
      { id: "grievances", href: "/support/grievances", perm: "care.manage", keywords: "complaint" },
      { id: "disputes", href: "/support/disputes", perm: "care.manage" },
      { id: "reviews", href: "/reviews", perm: "care.manage", keywords: "ratings reports" },
      {
        id: "dataRequests",
        href: "/customers/data-requests",
        perm: "customers.manage",
        keywords: "dpdp delete export privacy",
      },
    ],
  },
  {
    id: "money",
    icon: "money",
    routes: [
      { id: "money", href: "/money", perm: "money.view", keywords: "finance payments" },
      { id: "collections", href: "/money/collections", perm: "money.view", keywords: "cashfree" },
      { id: "moneyRefunds", href: "/money/refunds", perm: "money.view" },
      {
        id: "payouts",
        href: "/money/payouts",
        perm: "money.view",
        keywords: "settlement pay sellers",
      },
      { id: "adjustments", href: "/money/adjustments", perm: "money.view", keywords: "hold" },
      { id: "commissionEarned", href: "/money/commission", perm: "money.view" },
      { id: "ledger", href: "/money/ledger", perm: "money.view", keywords: "journal entries" },
      { id: "reconciliation", href: "/money/reconciliation", perm: "money.view" },
      { id: "cod", href: "/money/cod", perm: "money.view", keywords: "cash on delivery rider" },
      { id: "tax", href: "/money/tax", perm: "money.view", keywords: "gst tcs tds invoice" },
    ],
  },
  {
    id: "marketing",
    icon: "marketing",
    routes: [
      {
        id: "coupons",
        href: "/marketing/coupons",
        perm: "marketing.manage",
        keywords: "discount code",
      },
      { id: "promotions", href: "/promotions", perm: "marketing.manage", count: "promotions" },
      { id: "offers", href: "/marketing/offers", perm: "marketing.manage", keywords: "sale deal" },
      { id: "ads", href: "/marketing/ads", perm: "marketing.manage", keywords: "sponsored" },
      { id: "homepage", href: "/website/homepage", perm: "marketing.manage", keywords: "home cms" },
      { id: "banners", href: "/website/banners", perm: "marketing.manage" },
      { id: "websiteCollections", href: "/website/collections", perm: "marketing.manage" },
      {
        id: "pages",
        href: "/website/pages",
        perm: "marketing.manage",
        keywords: "terms policy cms",
      },
      { id: "help", href: "/website/help", perm: "marketing.manage", keywords: "faq articles" },
      {
        id: "notifications",
        href: "/marketing/notifications",
        perm: "notifications.manage",
        keywords: "push sms email whatsapp templates",
      },
    ],
  },
  {
    id: "reports",
    icon: "reports",
    routes: [
      { id: "reports", href: "/reports", perm: "reports.view", keywords: "analytics export" },
      { id: "sales", href: "/sales", perm: "reports.view", keywords: "feed live" },
      {
        id: "delivery",
        href: "/delivery",
        perm: "delivery.manage",
        keywords: "zones areas fees charge riders assignment",
      },
      { id: "riders", href: "/riders", perm: "delivery.manage", hidden: true, parent: "delivery" },
      { id: "staff", href: "/staff", perm: "staff.manage", keywords: "roles team users" },
      {
        id: "approvals",
        href: "/approvals",
        perm: "approvals.decide",
        keywords: "second approver",
      },
      { id: "audit", href: "/audit", perm: "audit.view", keywords: "log history" },
      {
        id: "settings",
        href: "/settings",
        perm: "settings.manage",
        keywords: "platform cod flags",
      },
      { id: "system", href: "/system", perm: "system.view", keywords: "health jobs queue" },
    ],
  },
];

export const ROUTES: AdminRoute[] = SECTIONS.flatMap((s) => s.routes);
const BY_ID = new Map(ROUTES.map((r) => [r.id, r]));

export const route = (id: RouteId): AdminRoute => BY_ID.get(id) as AdminRoute;
export const routeTitle = (id: RouteId) => ta(`admin.route.${id}.title`);
export const routeDescription = (id: RouteId) => ta(`admin.route.${id}.desc`);
export const sectionTitle = (id: SectionId) => ta(`admin.section.${id}`);
/** `<PageHeader {...routeHeader("payouts")} />`: title, description and section breadcrumb. */
export function routeHeader(id: RouteId) {
  const s = sectionOf(id);
  return {
    title: routeTitle(id),
    description: routeDescription(id),
    crumbs:
      s && s.id !== "dashboard" && s.routes[0]?.id !== id
        ? [{ label: sectionTitle(s.id), href: s.routes[0]?.href }]
        : undefined,
  };
}

export const sectionOf = (id: RouteId) => SECTIONS.find((s) => s.routes.some((r) => r.id === id));

/** The most specific route a path belongs to (`/orders/abc` → orders, `/orders/cancellations` → cancellations). */
export function matchRoute(path: string): AdminRoute | undefined {
  let best: AdminRoute | undefined;
  for (const r of ROUTES) {
    const hit = r.href === "/" ? path === "/" : path === r.href || path.startsWith(`${r.href}/`);
    if (hit && (!best || r.href.length > best.href.length)) best = r;
  }
  return best;
}

/** The menu item to highlight for a path (a hidden route highlights its parent). */
export function activeNavId(path: string): RouteId | undefined {
  const r = matchRoute(path);
  return r?.hidden ? r.parent : r?.id;
}

/** The staff member as the shell sees them (from `admin.me`). */
export interface Staff {
  userId: string;
  name: string;
  email: string | null;
  roles: string[];
  permissions: string[];
}

export const can = (staff: Pick<Staff, "permissions"> | null | undefined, perm?: Permission) =>
  !perm || Boolean(staff?.permissions.includes(perm));

/** The sections and items this staff member may see; empty sections drop out. */
export function visibleSections(staff: Pick<Staff, "permissions"> | null | undefined) {
  return SECTIONS.map((s) => ({
    ...s,
    routes: s.routes.filter((r) => !r.hidden && can(staff, r.perm)),
  })).filter((s) => s.routes.length > 0);
}

/* Quick actions (phase2plan.md 2: "the dashboard and the search box offer the frequent tasks directly"). */

export type QuickActionId =
  | "addProduct"
  | "registerSeller"
  | "approveProducts"
  | "createCoupon"
  | "refundOrder"
  | "runPayouts"
  | "setDeliveryCharge";

export interface QuickAction {
  id: QuickActionId;
  href: string;
  perm: Permission;
  keywords?: string;
}

/**
 * Where each quick action lands. Module pages own these URLs: `/products/new`, `/marketing/coupons/new` and
 * `/refunds/new` are "new" forms; `?` targets open the matching tab or dialog.
 */
export const QUICK_ACTIONS: QuickAction[] = [
  { id: "addProduct", href: "/own-store/new", perm: "catalog.manage", keywords: "new item" },
  {
    id: "registerSeller",
    href: "/sellers/new",
    perm: "sellers.review",
    keywords: "new shop onboard",
  },
  {
    id: "approveProducts",
    href: "/products/approvals",
    perm: "catalog.manage",
    keywords: "review",
  },
  {
    id: "createCoupon",
    href: "/marketing/coupons/new",
    perm: "marketing.manage",
    keywords: "discount",
  },
  { id: "refundOrder", href: "/refunds/new", perm: "refunds.create", keywords: "money back" },
  {
    id: "runPayouts",
    href: "/money/payouts",
    perm: "money.manage",
    keywords: "pay sellers settlement",
  },
  {
    id: "setDeliveryCharge",
    href: "/delivery#fees",
    perm: "delivery.manage",
    keywords: "fee shipping",
  },
];

export const quickActionTitle = (id: QuickActionId) => ta(`admin.quick.${id}`);
export const quickActionsFor = (staff: Pick<Staff, "permissions"> | null | undefined) =>
  QUICK_ACTIONS.filter((a) => can(staff, a.perm));
