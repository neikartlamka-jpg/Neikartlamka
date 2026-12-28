import AsyncStorage from "@react-native-async-storage/async-storage";
import type { Me } from "@toumun/contracts";
import { ORPCError } from "@toumun/api-client";

/** No answer from the server at all ("Network request failed", timeouts), as opposed to a refusal. */
export function isNetworkError(e: unknown): boolean {
  if (e instanceof ORPCError) return false;
  if (!(e instanceof Error)) return false;
  if (e.name === "AbortError" || e.name === "TimeoutError") return true;
  return e instanceof TypeError || /network request failed|failed to fetch|network error|load failed/i.test(e.message);
}

/** HTTP status of a refusal from the API, or null for no answer. */
export function errorStatus(e: unknown): number | null {
  if (e instanceof ORPCError) return e.status;
  if (e instanceof Error && "status" in e && typeof e.status === "number" && e.status > 0) return e.status;
  return null;
}

const ME_KEY = "tb_seller_me_v1";

/**
 * The last signed-in account, so a rider who opens the app with no signal stays signed in and can keep
 * working from the saved jobs (the server still checks the session on every synced action).
 */
export async function cachedMe(): Promise<Me | null> {
  try {
    const raw = await AsyncStorage.getItem(ME_KEY);
    return raw ? (JSON.parse(raw) as Me) : null;
  } catch {
    return null;
  }
}

export function saveMe(me: Me | null): void {
  if (me) AsyncStorage.setItem(ME_KEY, JSON.stringify(me)).catch(() => undefined);
}

export function forgetMe(): Promise<void> {
  return AsyncStorage.removeItem(ME_KEY).catch(() => undefined);
}
