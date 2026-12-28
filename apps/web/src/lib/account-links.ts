import type { Translate } from "@toumun/i18n";

/** The account menu (words in packages/i18n "account.<key>"), shared by the account sidebar, the account overview and the header dropdown. */
export const ACCOUNT_LINKS = [
  { href: "/orders", key: "orders" },
  { href: "/account/notifications", key: "notifications" },
  { href: "/account/returns", key: "returns" },
  { href: "/account/refunds", key: "refunds" },
  { href: "/account/payments", key: "payments" },
  { href: "/account/wishlist", key: "wishlist" },
  { href: "/account/alerts", key: "alerts" },
  { href: "/account/coupons", key: "coupons" },
  { href: "/account/reviews", key: "reviews" },
  { href: "/account/addresses", key: "addresses" },
  { href: "/account/support", key: "support" },
  { href: "/account/settings", key: "settings" },
] as const;

export type AccountLinkKey = (typeof ACCOUNT_LINKS)[number]["key"];

/** Window event that tells the header bell to refresh its unread count. */
export const NOTIFICATIONS_CHANGED = "neikart:notifications";

/** Translated title and note for an account menu entry (packages/i18n keys "account.<key>"). */
export function accountLinkText(
  t: Translate,
  key: AccountLinkKey,
): { title: string; note: string } {
  return { title: t(`account.${key}`), note: t(`account.${key}.note`) };
}

