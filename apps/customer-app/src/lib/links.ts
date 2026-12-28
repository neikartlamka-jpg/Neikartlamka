/** Maps a web-style href from the API ("/p/slug", "/s/slug", "/c/a/b", "/search?q=...") to a route in this app. */
export function resolveHref(href: string): string {
  const [pathPart = "", query] = href.split("?");
  if (pathPart.startsWith("/p/")) return `/product/${pathPart.slice(3)}`;
  if (pathPart.startsWith("/s/")) return `/shop/${pathPart.slice(3)}`;
  if (pathPart.startsWith("/c/")) return `/category/${pathPart.slice(3)}`;
  if (pathPart === "/search" || pathPart.startsWith("/search")) {
    // Keeps the word, the sort and new / second hand ("See all" links such as /search?sort=newest).
    const sp = new URLSearchParams(query ?? "");
    const cond = sp.get("condition") ?? sp.get("cond");
    const parts = [
      ["q", sp.get("q")],
      ["sort", sp.get("sort")?.match(/^[a-z_]{1,20}$/)?.[0] ?? null],
      [
        "condition",
        cond === "used" ? "second_hand" : cond === "new" || cond === "second_hand" ? cond : null,
      ],
    ].flatMap(([k, v]) => (v ? [`${k}=${encodeURIComponent(v)}`] : []));
    return parts.length ? `/search?${parts.join("&")}` : "/search";
  }
  return "/(tabs)";
}

/**
 * A website URL or path ("/orders/<id>", "/account/returns", "https://neikart.in/p/slug") → the route in this
 * app, or null. Used for notification taps and for verified app links (app/+native-intent.tsx).
 */
export function routeForWebPath(href: string): string | null {
  const path = href.replace(/^https?:\/\/[^/]+/i, "").replace(/#.*$/, "") || "/";
  const order = /^\/orders\/([0-9a-fA-F-]{8,})/.exec(path);
  if (order) return `/order/${order[1]}`;
  if (path === "/orders" || path.startsWith("/orders?")) return "/(tabs)/orders";
  if (path.startsWith("/returns")) return "/account/returns";
  if (path.startsWith("/refunds")) return "/account/refunds";
  if (path.startsWith("/account/")) return path.split("?")[0] ?? null;
  if (/^\/(p|s|c)\//.test(path) || path.startsWith("/search")) return resolveHref(path);
  return null;
}

/** The website, for links shared outside the app (tracking pages). */
export const SITE_URL = process.env.EXPO_PUBLIC_SITE_URL ?? "https://neikart.in";

/** Public order tracking page: works without signing in and shows no personal details. */
export const trackLink = (token: string) => `${SITE_URL}/track/${token}`;
