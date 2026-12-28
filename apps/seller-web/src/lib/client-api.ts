import { createApiClient } from "@toumun/api-client";
import { ts } from "@toumun/i18n/seller";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

/** Browser-side API client. Sends the session cookie (same site as the API). */
export const clientApi = createApiClient({ baseUrl: API_URL, credentials: "include" });

/** Turns an API error into one sentence a customer can act on. */
export function errorMessage(
  e: unknown,
  fallback = ts("seller.common.somethingWentWrongTryAgain"),
): string {
  if (
    e &&
    typeof e === "object" &&
    "message" in e &&
    typeof e.message === "string" &&
    e.message &&
    !/fetch|network/i.test(e.message)
  )
    return e.message;
  if (e instanceof TypeError) return ts("seller.common.offline");
  return fallback;
}
