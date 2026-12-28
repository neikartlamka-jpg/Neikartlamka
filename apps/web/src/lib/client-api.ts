import { createBrowserApiClient } from "@toumun/api-client/browser";
import type { Translate } from "@toumun/i18n";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

/** Browser-side API client. Sends the session cookie (same site as the API). Its transport loads on the first call. */
export const clientApi = createBrowserApiClient({ baseUrl: API_URL, credentials: "include" });

/** Turns an API error into one sentence a customer can act on. */
export function errorMessage(
  e: unknown,
  fallback = "Something went wrong. Please try again.",
  offline = "You seem to be offline. Check your connection and try again.",
): string {
  if (e && typeof e === "object" && "message" in e && typeof e.message === "string" && e.message && !/fetch|network/i.test(e.message)) return e.message;
  if (e instanceof TypeError) return offline;
  return fallback;
}

/**
 * errorMessage in the visitor's language: `const errorText = errorMessageFor(useT())`. The API's own
 * sentence still comes through as the server wrote it.
 */
export const errorMessageFor =
  (t: Translate) =>
  (e: unknown, fallback?: string): string =>
    errorMessage(e, fallback ?? t("web.error.generic"), t("web.error.offline"));
