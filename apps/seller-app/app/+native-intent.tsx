import { routeForSellerWebPath } from "../src/lib/web-links";

/**
 * Verified seller-website links (Android App Links, iOS Universal Links; app.config.ts) open here as full
 * https URLs and are rewritten to app screens: /orders → Orders, /reviews → Reviews, and so on (anything
 * else → home). The app's own toumunseller:// links (sign-in callbacks, email links) pass through untouched.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    if (/^https?:\/\//i.test(path)) return routeForSellerWebPath(path) ?? "/";
    return path;
  } catch {
    return path;
  }
}
