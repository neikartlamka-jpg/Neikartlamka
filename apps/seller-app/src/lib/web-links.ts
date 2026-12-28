/**
 * A seller-website URL or path ("/orders?tab=returns", "https://seller.neikart.in/reviews") → the screen in this
 * app, or null. Used for notification taps and for verified app links (app/+native-intent.tsx).
 */
export function routeForSellerWebPath(href: string): string | null {
  const path = href.replace(/^https?:\/\/[^/]+/i, "").replace(/#.*$/, "") || "/";
  if (path === "/orders" || path.startsWith("/orders?") || path.startsWith("/orders/")) {
    // Keep the chip the link asks for (e.g. a return request opens on Returns).
    const tab = /[?&]tab=([a-z_]+)/.exec(path)?.[1];
    return tab ? `/(tabs)/orders?tab=${tab}` : "/(tabs)/orders";
  }
  if (path.startsWith("/reviews")) return "/reviews";
  if (path.startsWith("/promotions")) return "/promotions";
  if (path.startsWith("/reports")) return "/reports";
  if (path.startsWith("/products")) return "/(tabs)/products";
  if (path === "/stock" || path.startsWith("/stock?")) return "/stock";
  if (path.startsWith("/notifications")) return "/notifications";
  // Disputes and the member's own questions: the Disputes screens (seller.disputes.*), one case or the list.
  const dispute = /^\/disputes\/([0-9a-f-]{36})(?:[/?]|$)/i.exec(path)?.[1];
  if (dispute) return `/disputes/${dispute.toLowerCase()}`;
  if (path === "/disputes" || path.startsWith("/disputes?") || path.startsWith("/disputes/")) {
    const query = path.includes("?") ? path.slice(path.indexOf("?")) : "";
    const tab = /[?&]tab=(mine)(?:&|$)/.exec(query)?.[1];
    const show = /[?&]show=(open|done|all)(?:&|$)/.exec(query)?.[1];
    const q = [tab ? `tab=${tab}` : null, show ? `show=${show}` : null].filter(Boolean).join("&");
    return q ? `/disputes?${q}` : "/disputes";
  }
  if (path === "/help" || path.startsWith("/help?")) return "/help";
  if (path.startsWith("/rider") || path.startsWith("/jobs")) return "/(rider)/jobs";
  return null;
}
