import { isNetworkError } from "./offline";
import { tNow } from "./i18n";

/** Every oRPC and fetch error in this app carries a readable message; fall back for anything that doesn't. */
export function errorMessage(e: unknown, fallback?: string): string {
  const t = tNow();
  if (isNetworkError(e)) return t("app.error.offline");
  if (e instanceof Error && e.message) return e.message;
  return fallback ?? t("app.error.generic");
}
