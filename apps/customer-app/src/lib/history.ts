/**
 * Recently viewed and recent searches on the phone. Signed in: kept on the account (engagement.*),
 * the same lists the website shows. Guest: kept in AsyncStorage and moved into the account
 * (engagement.mergeGuest) the first time the app is used signed in.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { ApiClient } from "@toumun/api-client";
import type { ProductCard } from "@toumun/contracts";

const VIEWS = "nk.recentViews";
const SEARCHES = "nk.recentSearches";
const MAX_LOCAL = 20;

type View = { productId: string; at: number };

async function read<T>(key: string): Promise<T[]> {
  try {
    const v = JSON.parse((await AsyncStorage.getItem(key)) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

const write = (key: string, value: unknown[]) =>
  AsyncStorage.setItem(key, JSON.stringify(value)).catch(() => undefined);

/** Moves guest history into the account. Safe to call often: it does nothing once the device lists are empty. */
export async function mergeGuestHistory(api: ApiClient): Promise<void> {
  const [views, searches] = await Promise.all([read<View>(VIEWS), read<string>(SEARCHES)]);
  if (!views.length && !searches.length) return;
  try {
    await api.engagement.mergeGuest({
      views: views.slice(0, MAX_LOCAL).reverse(),
      searches: searches.slice(0, MAX_LOCAL).reverse(),
    });
    await AsyncStorage.multiRemove([VIEWS, SEARCHES]);
  } catch {
    /* try again next time */
  }
}

export async function recordView(
  api: ApiClient,
  signedIn: boolean,
  productId: string,
): Promise<void> {
  if (signedIn) {
    await api.engagement.recordView({ productId }).catch(() => undefined);
    return;
  }
  const views = (await read<View>(VIEWS)).filter((v) => v.productId !== productId);
  await write(VIEWS, [{ productId, at: Date.now() }, ...views].slice(0, MAX_LOCAL));
}

/** `point`: the browsing locality, so the cards' delivery lines are for it. */
export async function loadRecentlyViewed(
  api: ApiClient,
  signedIn: boolean,
  limit = 12,
  point?: { lng: number; lat: number; pincode?: string; locality?: string },
): Promise<ProductCard[]> {
  if (signedIn) {
    await mergeGuestHistory(api);
    return api.engagement.recentlyViewed({ limit, point });
  }
  const ids = (await read<View>(VIEWS)).slice(0, limit).map((v) => v.productId);
  return ids.length ? api.engagement.productCards({ ids, point }) : [];
}

export async function clearRecentlyViewed(api: ApiClient, signedIn: boolean): Promise<void> {
  await write(VIEWS, []);
  if (signedIn) await api.engagement.clearRecentlyViewed({}).catch(() => undefined);
}

export async function recordSearch(api: ApiClient, signedIn: boolean, q: string): Promise<void> {
  const term = q.trim().replace(/\s+/g, " ").slice(0, 80);
  if (!term) return;
  if (signedIn) {
    await api.engagement.recordSearch({ q: term }).catch(() => undefined);
    return;
  }
  const rest = (await read<string>(SEARCHES)).filter((s) => s.toLowerCase() !== term.toLowerCase());
  await write(SEARCHES, [term, ...rest].slice(0, MAX_LOCAL));
}

export async function loadSearches(api: ApiClient, signedIn: boolean): Promise<string[]> {
  if (signedIn) {
    await mergeGuestHistory(api);
    return (await api.engagement.searchHistory({})).slice(0, 8);
  }
  return (await read<string>(SEARCHES)).slice(0, 8);
}

export async function clearSearches(api: ApiClient, signedIn: boolean): Promise<void> {
  await write(SEARCHES, []);
  if (signedIn) await api.engagement.clearSearchHistory({}).catch(() => undefined);
}
