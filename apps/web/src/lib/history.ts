"use client";

/**
 * Shopping memory in the browser: recently viewed, recent searches and the compare list.
 * Signed in: kept on the account (engagement.*). Guest: kept in localStorage and moved into the
 * account (engagement.mergeGuest) the first time a call succeeds after signing in.
 */
import { useSyncExternalStore } from "react";
import { ORPCError } from "@toumun/api-client/browser";
import type { ProductCard } from "@toumun/contracts";
import { translatorFor, type Translate } from "@toumun/i18n";

type LngLat = { lng: number; lat: number };
import { clientApi } from "./client-api";

const VIEWS = "nk.recentViews";
const SEARCHES = "nk.recentSearches";
const COMPARE = "nk.compare";
const MAX_LOCAL = 20;
export const COMPARE_MAX = 4;

type View = { productId: string; at: number };

const isBrowser = () => typeof window !== "undefined";

function read<T>(key: string): T[] {
  if (!isBrowser()) return [];
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

function write(key: string, value: unknown[]) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode or full: history is a nicety */
  }
  window.dispatchEvent(new Event(`nk:${key}`));
}

export const isUnauthorized = (e: unknown) => e instanceof ORPCError && e.code === "UNAUTHORIZED";

let merging: Promise<void> | null = null;

/** Moves guest history into the account once. Call only after a signed-in call has succeeded. */
function mergeGuest(): Promise<void> {
  const views = read<View>(VIEWS);
  const searches = read<string>(SEARCHES);
  if (!views.length && !searches.length) return Promise.resolve();
  merging ??= clientApi.engagement
    .mergeGuest({
      views: views.slice(0, MAX_LOCAL).reverse(),
      searches: searches.slice(0, MAX_LOCAL).reverse(),
    })
    .then(() => {
      localStorage.removeItem(VIEWS);
      localStorage.removeItem(SEARCHES);
    })
    .catch(() => undefined)
    .finally(() => {
      merging = null;
    });
  return merging;
}

/* Recently viewed ---------------------------------------------------------------- */

function rememberView(productId: string) {
  const views = read<View>(VIEWS).filter((v) => v.productId !== productId);
  write(VIEWS, [{ productId, at: Date.now() }, ...views].slice(0, MAX_LOCAL));
}

/** Guests keep views on this device; signed-in shoppers keep them on the account. */
export async function recordView(productId: string, signedIn: boolean): Promise<void> {
  if (!signedIn) return rememberView(productId);
  try {
    await clientApi.engagement.recordView({ productId });
    await mergeGuest();
  } catch (e) {
    if (isUnauthorized(e)) rememberView(productId);
  }
}

function localRecentlyViewed(point: LngLat | undefined, limit: number): Promise<ProductCard[]> {
  const ids = read<View>(VIEWS)
    .slice(0, limit)
    .map((v) => v.productId);
  if (!ids.length) return Promise.resolve([]);
  return clientApi.engagement.productCards({ ids, point }).catch(() => []);
}

export async function loadRecentlyViewed(
  point: LngLat | undefined,
  limit: number,
  signedIn: boolean,
): Promise<ProductCard[]> {
  if (!signedIn) return localRecentlyViewed(point, limit);
  try {
    await mergeGuest();
    return await clientApi.engagement.recentlyViewed({ limit, point });
  } catch (e) {
    if (!isUnauthorized(e)) return [];
    const ids = read<View>(VIEWS)
      .slice(0, limit)
      .map((v) => v.productId);
    if (!ids.length) return [];
    return clientApi.engagement.productCards({ ids, point }).catch(() => []);
  }
}

export async function clearRecentlyViewed(): Promise<void> {
  write(VIEWS, []);
  await clientApi.engagement.clearRecentlyViewed({}).catch(() => undefined);
}

/* Recent searches ---------------------------------------------------------------- */

export function localSearches(): string[] {
  return read<string>(SEARCHES);
}

export async function recordSearch(q: string, signedIn: boolean): Promise<void> {
  const term = q.trim().replace(/\s+/g, " ").slice(0, 80);
  if (!term) return;
  if (signedIn) {
    try {
      await clientApi.engagement.recordSearch({ q: term });
      await mergeGuest();
      return;
    } catch (e) {
      if (!isUnauthorized(e)) return;
    }
  }
  const rest = read<string>(SEARCHES).filter((s) => s.toLowerCase() !== term.toLowerCase());
  write(SEARCHES, [term, ...rest].slice(0, MAX_LOCAL));
}

export async function loadSearches(signedIn: boolean): Promise<string[]> {
  if (!signedIn) return localSearches().slice(0, 8);
  try {
    await mergeGuest();
    return (await clientApi.engagement.searchHistory({})).slice(0, 8);
  } catch {
    return localSearches().slice(0, 8);
  }
}

export async function removeSearch(q: string, signedIn: boolean): Promise<void> {
  write(
    SEARCHES,
    read<string>(SEARCHES).filter((s) => s.toLowerCase() !== q.toLowerCase()),
  );
  if (signedIn) await clientApi.engagement.removeSearch({ q }).catch(() => undefined);
}

export async function clearSearches(signedIn: boolean): Promise<void> {
  write(SEARCHES, []);
  if (signedIn) await clientApi.engagement.clearSearchHistory({}).catch(() => undefined);
}

/* Compare list (device only) -------------------------------------------------------- */

export type CompareEntry = {
  id: string;
  slug: string;
  title: string;
  categoryPath: string | null;
  imageKey: string | null;
};

const compareSubscribe = (cb: () => void) => {
  const on = (e: Event | StorageEvent) => {
    if (!(e instanceof StorageEvent) || e.key === COMPARE) cb();
  };
  window.addEventListener(`nk:${COMPARE}`, on);
  window.addEventListener("storage", on);
  return () => {
    window.removeEventListener(`nk:${COMPARE}`, on);
    window.removeEventListener("storage", on);
  };
};
let compareRaw = "";
let compareCache: CompareEntry[] = [];
const compareSnapshot = (): CompareEntry[] => {
  const raw = localStorage.getItem(COMPARE) ?? "[]";
  if (raw !== compareRaw) {
    compareRaw = raw;
    compareCache = read<CompareEntry>(COMPARE);
  }
  return compareCache;
};
const EMPTY: CompareEntry[] = [];

/** The compare list, live across tabs and components. Empty during server rendering. */
export function useCompareList(): CompareEntry[] {
  return useSyncExternalStore(compareSubscribe, compareSnapshot, () => EMPTY);
}

/**
 * Adds or removes an item. Returns a message when it can't be added: the list holds up to 4 items
 * from one category (the first item's).
 */
export function toggleCompare(
  item: CompareEntry,
  t: Translate = translatorFor("en", {}),
): string | null {
  const list = read<CompareEntry>(COMPARE);
  if (list.some((x) => x.id === item.id)) {
    write(
      COMPARE,
      list.filter((x) => x.id !== item.id),
    );
    return null;
  }
  if (list.length >= COMPARE_MAX)
    return t("web.browse.compareMax", { max: COMPARE_MAX });
  const first = list[0];
  if (first && item.categoryPath && first.categoryPath && first.categoryPath !== item.categoryPath)
    return t("web.browse.compareSameCategory");
  write(COMPARE, [...list, item]);
  return null;
}

export function removeFromCompare(id: string) {
  write(
    COMPARE,
    read<CompareEntry>(COMPARE).filter((x) => x.id !== id),
  );
}

export function clearCompare() {
  write(COMPARE, []);
}
