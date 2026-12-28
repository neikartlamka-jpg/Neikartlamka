import { ta } from "@toumun/i18n/admin";
import { createApiClient } from "@toumun/api-client";
import { reconfirmFetch } from "./reconfirm";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

/**
 * Browser-side API client. Sends the session cookie (same site as the API), and asks "Confirm it's you" when an
 * action needs a fresh second step (lib/reconfirm.ts).
 */
export const clientApi = createApiClient({
  baseUrl: API_URL,
  credentials: "include",
  fetch: reconfirmFetch,
});

/** Turns an API error into one sentence a customer can act on. */
export function errorMessage(e: unknown, fallback = ta("admin.errors.generic")): string {
  if (
    e &&
    typeof e === "object" &&
    "message" in e &&
    typeof e.message === "string" &&
    e.message &&
    !/fetch|network/i.test(e.message)
  )
    return e.message;
  if (e instanceof TypeError) return ta("admin.errors.offline");
  return fallback;
}
