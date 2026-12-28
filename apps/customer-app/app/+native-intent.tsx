import { routeForWebPath } from "../src/lib/links";

/**
 * Verified website links (Android App Links, iOS Universal Links; app.config.ts) open here as full https URLs.
 * Website paths are rewritten to app routes: /p/<slug> → product, /s/<slug> → shop, /orders/<id> → order.
 * The app's own toumun:// links (sign-in callbacks, email links) pass through untouched.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    if (/^https?:\/\//i.test(path)) return routeForWebPath(path) ?? "/";
    return path;
  } catch {
    return path;
  }
}
