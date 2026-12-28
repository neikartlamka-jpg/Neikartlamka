import AsyncStorage from "@react-native-async-storage/async-storage";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { ApiClient } from "@toumun/api-client";
import * as Crypto from "expo-crypto";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { AppState } from "react-native";
import { useAuth } from "./auth-context";
import { errorStatus, isNetworkError } from "./network";
import { ts } from "@toumun/i18n/seller";

/**
 * Stock edits that work without signal (docs/phase1-gaps.md SA7), a sibling of the rider queue.
 *
 * An edit ("this variant now has 12 on hand") is saved on the phone first, then sent. Without signal it waits
 * and is sent when the phone can reach the server again. Each edit carries its own idempotency key
 * (stock.update), so a replay or a retry after a lost answer is applied only once. A newer edit of the same
 * variant replaces an older one still waiting, so only the count the seller last typed is sent.
 * Refusals (for example "3 are already held for orders") stay on the list for the seller to see.
 */

export interface StockEdit {
  /** Also the idempotency key sent to the server. */
  id: string;
  variantId: string;
  label: string;
  onHand: number;
  createdAt: number;
  state: "waiting" | "refused";
  error?: string;
}

interface Snapshot {
  edits: StockEdit[];
  offline: boolean;
  syncing: boolean;
}

export type EditOutcome =
  { kind: "done" } | { kind: "queued" } | { kind: "refused"; message: string };

const RETRY_MS = 15_000;

class StockQueue {
  private snap: Snapshot = { edits: [], offline: false, syncing: false };
  private readonly listeners = new Set<() => void>();
  private readonly loaded: Promise<void>;
  private flushing: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly userId: string,
    private readonly api: ApiClient,
    private readonly queryClient: QueryClient,
  ) {
    this.loaded = this.load();
  }

  private get storeKey() {
    return `tb_stock_queue_v1:${this.userId}`;
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getSnapshot = () => this.snap;

  private set(patch: Partial<Snapshot>) {
    this.snap = { ...this.snap, ...patch };
    for (const l of this.listeners) l();
  }

  private async load() {
    try {
      const raw = await AsyncStorage.getItem(this.storeKey);
      if (raw) this.set({ edits: JSON.parse(raw) as StockEdit[] });
    } catch {
      /* start empty */
    }
  }

  private persist() {
    AsyncStorage.setItem(this.storeKey, JSON.stringify(this.snap.edits)).catch(() => undefined);
  }

  /** Saves the edit on the phone, tries to send it, and says what happened to it. */
  async enqueue(variantId: string, label: string, onHand: number): Promise<EditOutcome> {
    await this.loaded;
    const edit: StockEdit = {
      id: `se-${Crypto.randomUUID()}`,
      variantId,
      label,
      onHand,
      createdAt: Date.now(),
      state: "waiting",
    };
    // Only the latest count per variant matters: drop older waiting or refused edits of it.
    this.set({ edits: [...this.snap.edits.filter((e) => e.variantId !== variantId), edit] });
    this.persist();
    this.ensureTimer();
    await this.flush();
    const now = this.snap.edits.find((e) => e.id === edit.id);
    if (!now) return { kind: "done" };
    if (now.state === "refused")
      return { kind: "refused", message: now.error ?? ts("seller.stock.serverRefused") };
    return { kind: "queued" };
  }

  flush(): Promise<void> {
    if (this.flushing) return this.flushing.then(() => this.flushOnce());
    return this.flushOnce();
  }

  private flushOnce(): Promise<void> {
    if (this.flushing) return this.flushing;
    this.flushing = (async () => {
      await this.loaded;
      if (!this.snap.edits.some((e) => e.state === "waiting")) return;
      this.set({ syncing: true });
      let changed = false;
      try {
        for (;;) {
          const next = this.snap.edits.find((e) => e.state === "waiting");
          if (!next) break;
          try {
            await this.api.stock.update({
              variantId: next.variantId,
              onHand: next.onHand,
              idempotencyKey: next.id,
            });
            changed = true;
            this.set({ edits: this.snap.edits.filter((e) => e.id !== next.id), offline: false });
            this.persist();
          } catch (e) {
            const status = errorStatus(e);
            if (status === null || status >= 500 || status === 408) {
              if (isNetworkError(e) || status === null) this.set({ offline: true });
              break;
            }
            changed = true;
            const message =
              e instanceof Error && e.message ? e.message : ts("seller.stock.serverRefused");
            this.set({
              edits: this.snap.edits.map((x) =>
                x.id === next.id ? { ...x, state: "refused" as const, error: message } : x,
              ),
            });
            this.persist();
          }
        }
      } finally {
        this.set({ syncing: false });
        this.flushing = null;
        if (changed) {
          void this.queryClient.invalidateQueries({ queryKey: ["stock"] });
          void this.queryClient.invalidateQueries({ queryKey: ["seller", "products"] });
          void this.queryClient.invalidateQueries({ queryKey: ["seller", "home"] });
        }
      }
    })();
    return this.flushing;
  }

  dismiss(id: string) {
    this.set({ edits: this.snap.edits.filter((e) => e.id !== id) });
    this.persist();
  }

  setOffline(offline: boolean) {
    if (this.snap.offline !== offline) this.set({ offline });
    if (!offline && this.snap.edits.some((e) => e.state === "waiting")) void this.flush();
  }

  private ensureTimer() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (!this.snap.edits.some((e) => e.state === "waiting")) {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        return;
      }
      void this.flush();
    }, RETRY_MS);
  }

  start() {
    void this.loaded.then(() => {
      if (this.snap.edits.some((e) => e.state === "waiting")) {
        this.ensureTimer();
        void this.flush();
      }
    });
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

const Ctx = createContext<StockQueue | null>(null);

/** Inside AuthProvider and QueryClientProvider; one queue per signed-in person. */
export function StockQueueProvider({ children }: { children: ReactNode }) {
  const { me, api } = useAuth();
  const userId = me?.id ?? null;
  const queryClient = useQueryClient();
  const queue = useMemo(
    () => (userId ? new StockQueue(userId, api, queryClient) : null),
    [userId, api, queryClient],
  );

  useEffect(() => {
    if (!queue) return;
    queue.start();
    const app = AppState.addEventListener("change", (s) => {
      if (s === "active") void queue.flush();
    });
    // A stock list that loads again means the server is reachable: send what is waiting.
    const unsub = queryClient.getQueryCache().subscribe((e) => {
      if (e.type !== "updated" || e.query.queryKey[0] !== "stock") return;
      if (e.action.type === "success") queue.setOffline(false);
      if (e.action.type === "error" && isNetworkError(e.action.error)) queue.setOffline(true);
    });
    return () => {
      queue.stop();
      app.remove();
      unsub();
    };
  }, [queue, queryClient]);

  return <Ctx.Provider value={queue}>{children}</Ctx.Provider>;
}

const EMPTY: Snapshot = { edits: [], offline: false, syncing: false };
const noop = () => () => undefined;

export function useStockQueue() {
  const queue = useContext(Ctx);
  const snap = useSyncExternalStore(queue?.subscribe ?? noop, queue?.getSnapshot ?? (() => EMPTY));
  return {
    ...snap,
    setStock: (variantId: string, label: string, onHand: number): Promise<EditOutcome> =>
      queue
        ? queue.enqueue(variantId, label, onHand)
        : Promise.resolve({ kind: "refused", message: ts("seller.common.signInAgain") }),
    dismiss: (id: string) => queue?.dismiss(id),
    retry: () => void queue?.flush(),
  };
}
