import AsyncStorage from "@react-native-async-storage/async-storage";
import { QueryCache, QueryClient, dehydrate, hydrate, type Query } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState } from "react-native";
import { API_URL } from "./api-client-factory";
import { useAuth } from "./auth-context";

/**
 * Offline support for the customer app (plan.md 7, "Offline"):
 *  - a connection flag, set by real request outcomes plus a small probe of GET /up while offline;
 *  - the last-loaded home, categories, viewed products, orders and addresses saved on the phone and put
 *    back into the query cache on launch, so the app opens and shows them with no network.
 * The cart is already kept on the phone (lib/cart.tsx). The saved copy is bounded by count and size.
 */

// ── Connection flag ──────────────────────────────────────────────────────────

let online = true;
const listeners = new Set<() => void>();
const onlineListeners = new Set<() => void>();

export function setOnline(next: boolean) {
  if (online === next) return;
  online = next;
  for (const l of listeners) l();
  if (next) for (const l of onlineListeners) l();
  if (!next) startProbing();
}

export function useOnline(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => online,
  );
}

/** "Network request failed" (React Native), "Failed to fetch" (web), timeouts: no answer from the server. */
export function isNetworkError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  if (e.name === "AbortError" || e.name === "TimeoutError") return true;
  return e instanceof TypeError || /network request failed|failed to fetch|network error|load failed/i.test(e.message);
}

let probeTimer: ReturnType<typeof setInterval> | null = null;

async function probe(): Promise<void> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 5_000);
  try {
    const res = await fetch(`${API_URL}/up`, { signal: ctrl.signal });
    setOnline(res.ok);
  } catch {
    setOnline(false);
  } finally {
    clearTimeout(t);
  }
}

function startProbing() {
  if (probeTimer) return;
  probeTimer = setInterval(() => {
    if (online) {
      if (probeTimer) clearInterval(probeTimer);
      probeTimer = null;
      return;
    }
    void probe();
  }, 10_000);
}

// ── Query client ─────────────────────────────────────────────────────────────

const DAY = 24 * 60 * 60_000;

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (e) => {
      if (isNetworkError(e)) setOnline(false);
    },
    onSuccess: () => setOnline(true),
  }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Saved pages must outlive a short visit so they can be written to the phone.
      gcTime: DAY,
      // No answer at all: show the saved copy straight away instead of retrying into a spinner.
      retry: (n, e) => !isNetworkError(e) && n < 1,
    },
  },
});

onlineListeners.add(() => void queryClient.refetchQueries({ type: "active", stale: true }));

// ── Saved copy on the phone ──────────────────────────────────────────────────

const STORE_KEY = "tb_query_cache_v1";
const MAX_AGE = 7 * DAY;
const MAX_BYTES = 1_200_000;

/** What is kept, and how many of each (newest first). */
const KEEP: Record<string, number> = {
  "catalog.home": 1,
  "catalog.categories": 1,
  "catalog.product": 25,
  "catalog.category": 6,
  "catalog.store": 6,
  "orders.list": 1,
  "orders.get": 10,
  "account.addresses": 1,
  "location.localities": 1,
};
/** Belongs to the signed-in customer: dropped on sign-out. */
const PERSONAL = new Set(["orders.list", "orders.get", "account.addresses"]);
/** Dropped first (oldest first) when the copy is over MAX_BYTES. */
const SHED_ORDER = ["catalog.product", "catalog.category", "catalog.store", "orders.get"];

const nameOf = (q: Query) => String(q.queryKey[0]);

function pick(): Query[] {
  const groups = new Map<string, Query[]>();
  for (const q of queryClient.getQueryCache().getAll()) {
    const name = nameOf(q);
    if (!(name in KEEP) || q.state.status !== "success" || q.state.data === undefined) continue;
    groups.set(name, [...(groups.get(name) ?? []), q]);
  }
  const out: Query[] = [];
  for (const [name, qs] of groups) out.push(...qs.sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt).slice(0, KEEP[name]));
  return out;
}

function serialize(): string | null {
  let chosen = pick();
  for (let guard = 0; guard < 100; guard++) {
    const keep = new Set(chosen);
    const json = JSON.stringify({ v: 1, savedAt: Date.now(), state: dehydrate(queryClient, { shouldDehydrateQuery: (q) => keep.has(q) }) });
    if (json.length <= MAX_BYTES) return json;
    // Over the cap: drop the oldest page of the most expendable kind and try again.
    const victim = SHED_ORDER.map((name) => chosen.filter((q) => nameOf(q) === name).sort((a, b) => a.state.dataUpdatedAt - b.state.dataUpdatedAt)[0]).find(Boolean);
    if (!victim) return null;
    chosen = chosen.filter((q) => q !== victim);
  }
  return null;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function saveSoon(delay = 2_000) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const json = serialize();
    if (json) AsyncStorage.setItem(STORE_KEY, json).catch(() => undefined);
  }, delay);
}

async function restore(): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(STORE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as { v: number; savedAt: number; state: Parameters<typeof hydrate>[1] };
    if (saved.v !== 1 || Date.now() - saved.savedAt > MAX_AGE) {
      await AsyncStorage.removeItem(STORE_KEY);
      return;
    }
    hydrate(queryClient, saved.state);
  } catch {
    await AsyncStorage.removeItem(STORE_KEY).catch(() => undefined);
  }
}

/** Removes the signed-in customer's orders and addresses, from memory and from the phone. */
export function forgetPersonalData() {
  queryClient.removeQueries({ predicate: (q) => PERSONAL.has(nameOf(q)) });
  saveSoon(0);
}

/**
 * Puts the saved copy back before the screens mount (or after 1.5 s at most), then keeps it up to date.
 * Must sit inside AuthProvider: signing out drops personal data.
 */
export function OfflineCacheProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const { token, loading } = useAuth();
  const hadToken = useRef<boolean | null>(null);

  useEffect(() => {
    let alive = true;
    const fallback = setTimeout(() => alive && setReady(true), 1_500);
    void restore().finally(() => {
      clearTimeout(fallback);
      if (alive) setReady(true);
    });
    void probe();
    const unsub = queryClient.getQueryCache().subscribe((e) => {
      if (e.type === "updated" && e.action.type === "success" && nameOf(e.query) in KEEP) saveSoon();
      if (e.type === "removed" && nameOf(e.query) in KEEP) saveSoon();
    });
    const app = AppState.addEventListener("change", (s) => {
      if (s === "active" && !online) void probe();
      if (s === "background") saveSoon(0);
    });
    return () => {
      alive = false;
      clearTimeout(fallback);
      unsub();
      app.remove();
    };
  }, []);

  // Signed out (or the saved session is gone on launch): never show someone's orders to the next person.
  useEffect(() => {
    if (loading || !ready) return;
    if (!token && hadToken.current !== false) forgetPersonalData();
    hadToken.current = Boolean(token);
  }, [token, loading, ready]);

  return ready ? children : null;
}
