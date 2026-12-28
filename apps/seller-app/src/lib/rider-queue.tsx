import AsyncStorage from "@react-native-async-storage/async-storage";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { ApiClient } from "@toumun/api-client";
import { ts } from "@toumun/i18n/seller";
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
import { API_URL } from "./api";
import { useAuth } from "./auth-context";
import { errorStatus, isNetworkError } from "./network";

/**
 * Rider actions that work without signal (plan.md 8.3, phase1plan.md "Offline").
 *
 * Every action (picked up, delivered with the customer's code and cash, failed attempt, proof photo) is put
 * in a queue saved on the phone first, then sent. Without signal it waits; it is replayed in the order the
 * rider did things once the phone can reach the server again. Each action carries its own idempotency key,
 * so a replay, or a retry after an answer was lost, is applied only once.
 *
 * The delivery code is never checked on the phone: a delivery typed in offline shows as "code not checked
 * yet" until the server verifies it on sync, and the rider is told the result.
 */

export type RiderAction =
  | { type: "pickup"; sellerOrderId: string; subOrderNo: string }
  | {
      type: "deliver";
      sellerOrderId: string;
      subOrderNo: string;
      otp: string;
      cashCollected: boolean;
    }
  | { type: "fail"; sellerOrderId: string; subOrderNo: string; reason: string }
  | {
      type: "proof";
      sellerOrderId: string;
      subOrderNo: string;
      uri: string;
      name: string;
      mime: string;
    }
  | { type: StepType; sellerOrderId: string; subOrderNo: string };

/**
 * One-tap job steps with no extra input: taking an offered job (phase1plan.md 9.12), re-attempt, return to the
 * shop (R3), and return pickups (phase1plan.md 9.3).
 */
export const STEP_TYPES = [
  "claim",
  "reattempt",
  "startRto",
  "finishRto",
  "returnPickup",
  "returnDropped",
] as const;
export type StepType = (typeof STEP_TYPES)[number];
const isStep = (t: RiderAction["type"]): t is StepType =>
  (STEP_TYPES as readonly string[]).includes(t);

export type QueuedAction = RiderAction & {
  /** Also the idempotency key sent to the server. */
  id: string;
  createdAt: number;
  state: "waiting" | "refused";
  error?: string;
};

export interface SyncResult {
  id: string;
  type: RiderAction["type"];
  subOrderNo: string;
  ok: boolean;
  message: string;
  at: number;
}

export type RunOutcome = { id: string } & (
  { kind: "done" } | { kind: "queued" } | { kind: "refused"; message: string }
);

interface Snapshot {
  actions: QueuedAction[];
  results: SyncResult[];
  offline: boolean;
  syncing: boolean;
}

const RETRY_MS = 15_000;
const JOBS_KEY = ["rider", "jobs"] as const;

const DONE_MESSAGE: Record<RiderAction["type"], string> = {
  claim: ts("seller.rider.done.claim"),
  pickup: ts("seller.rider.done.pickup"),
  deliver: ts("seller.rider.done.deliver"),
  fail: ts("seller.rider.done.fail"),
  proof: ts("seller.rider.done.proof"),
  reattempt: ts("seller.rider.done.reattempt"),
  startRto: ts("seller.rider.done.startRto"),
  finishRto: ts("seller.rider.handedBackToShop"),
  returnPickup: ts("seller.rider.step.returnCollected"),
  returnDropped: ts("seller.rider.done.returnDropped"),
};

class RiderQueue {
  private snap: Snapshot = { actions: [], results: [], offline: false, syncing: false };
  private readonly listeners = new Set<() => void>();
  private loaded: Promise<void>;
  private flushing: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly userId: string,
    private readonly api: ApiClient,
    private readonly token: string | null,
    private readonly queryClient: QueryClient,
  ) {
    this.loaded = this.load();
  }

  private get storeKey() {
    return `tb_rider_queue_v1:${this.userId}`;
  }
  private get jobsKey() {
    return `tb_rider_jobs_v1:${this.userId}`;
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
      const [raw, jobs] = await Promise.all([
        AsyncStorage.getItem(this.storeKey),
        AsyncStorage.getItem(this.jobsKey),
      ]);
      if (raw) this.set({ actions: JSON.parse(raw) as QueuedAction[] });
      // Last jobs list, so the rider can work from it when the app opens without signal.
      if (jobs && !this.queryClient.getQueryData(JOBS_KEY)) {
        const saved = JSON.parse(jobs) as { at: number; data: unknown };
        this.queryClient.setQueryData(JOBS_KEY, saved.data, { updatedAt: saved.at });
      }
    } catch {
      /* start empty */
    }
  }

  private persist() {
    AsyncStorage.setItem(this.storeKey, JSON.stringify(this.snap.actions)).catch(() => undefined);
  }

  saveJobs(data: unknown) {
    AsyncStorage.setItem(this.jobsKey, JSON.stringify({ at: Date.now(), data })).catch(
      () => undefined,
    );
  }

  setOffline(offline: boolean) {
    if (this.snap.offline !== offline) this.set({ offline });
    if (!offline && this.snap.actions.some((a) => a.state === "waiting")) void this.flush();
  }

  /** Saves the action on the phone, tries to send it (and anything before it), and says what happened to it. */
  async run(action: RiderAction): Promise<RunOutcome> {
    await this.loaded;
    const queued: QueuedAction = {
      ...action,
      id: `ra-${Crypto.randomUUID()}`,
      createdAt: Date.now(),
      state: "waiting",
    };
    this.set({ actions: [...this.snap.actions, queued] });
    this.persist();
    this.ensureTimer();
    await this.flush();
    const now = this.snap.actions.find((a) => a.id === queued.id);
    if (!now) return { id: queued.id, kind: "done" };
    if (now.state === "refused")
      return {
        id: queued.id,
        kind: "refused",
        message: now.error ?? ts("seller.rider.serverRefused"),
      };
    return { id: queued.id, kind: "queued" };
  }

  /** Sends waiting actions one by one, oldest first. Stops at the first one that gets no answer. */
  flush(): Promise<void> {
    if (this.flushing) return this.flushing.then(() => this.flushOnce());
    return this.flushOnce();
  }

  private flushOnce(): Promise<void> {
    if (this.flushing) return this.flushing;
    this.flushing = (async () => {
      await this.loaded;
      if (!this.snap.actions.some((a) => a.state === "waiting")) return;
      this.set({ syncing: true });
      let changed = false;
      try {
        for (;;) {
          const next = this.snap.actions.find((a) => a.state === "waiting");
          if (!next) break;
          try {
            await this.send(next);
            changed = true;
            this.finish(next, { ok: true, message: DONE_MESSAGE[next.type] });
            if (this.snap.offline) this.set({ offline: false });
          } catch (e) {
            const status = errorStatus(e);
            // No answer, or the server is having trouble: keep it (and everything after it) for later.
            if (status === null || status >= 500 || status === 408) {
              if (isNetworkError(e) || status === null) this.set({ offline: true });
              break;
            }
            // Refused (wrong code, someone else took the job, already closed): the rider must see it.
            changed = true;
            const message =
              e instanceof Error && e.message ? e.message : ts("seller.rider.serverRefused");
            this.set({
              actions: this.snap.actions.map((a) =>
                a.id === next.id ? { ...a, state: "refused" as const, error: message } : a,
              ),
            });
            this.persist();
            this.pushResult(next, { ok: false, message });
          }
        }
      } finally {
        this.set({ syncing: false });
        this.flushing = null;
        if (changed) void this.queryClient.invalidateQueries({ queryKey: JOBS_KEY });
      }
    })();
    return this.flushing;
  }

  private async send(a: QueuedAction) {
    if (isStep(a.type)) {
      await this.api.rider[a.type]({ sellerOrderId: a.sellerOrderId, idempotencyKey: a.id });
      return;
    }
    switch (a.type) {
      case "pickup":
        await this.api.rider.pickup({ sellerOrderId: a.sellerOrderId, idempotencyKey: a.id });
        return;
      case "deliver":
        await this.api.rider.deliver({
          sellerOrderId: a.sellerOrderId,
          otp: a.otp,
          cashCollected: a.cashCollected,
          idempotencyKey: a.id,
        });
        return;
      case "fail":
        await this.api.rider.fail({
          sellerOrderId: a.sellerOrderId,
          reason: a.reason,
          idempotencyKey: a.id,
        });
        return;
      case "proof": {
        const form = new FormData();
        form.append("file", { uri: a.uri, name: a.name, type: a.mime } as unknown as Blob);
        form.append("sellerOrderId", a.sellerOrderId);
        form.append("idempotencyKey", a.id);
        const res = await fetch(`${API_URL}/upload/proof`, {
          method: "POST",
          headers: this.token ? { Authorization: `Bearer ${this.token}` } : {},
          body: form,
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { message?: string } | null;
          throw Object.assign(new ProofError(body?.message ?? ts("seller.rider.photoUploadFailed")), {
            status: res.status,
          });
        }
        return;
      }
    }
  }

  private finish(a: QueuedAction, r: { ok: boolean; message: string }) {
    this.set({ actions: this.snap.actions.filter((x) => x.id !== a.id) });
    this.persist();
    this.pushResult(a, r);
  }

  private pushResult(a: QueuedAction, r: { ok: boolean; message: string }) {
    // Only what the rider needs to know: deliveries and refusals. Keep the last few.
    if (r.ok && a.type !== "deliver") return;
    this.set({
      results: [
        {
          id: a.id,
          type: a.type,
          subOrderNo: a.subOrderNo,
          ok: r.ok,
          message: r.message,
          at: Date.now(),
        },
        ...this.snap.results,
      ].slice(0, 5),
    });
  }

  dismiss(id: string) {
    this.set({
      actions: this.snap.actions.filter((a) => a.id !== id),
      results: this.snap.results.filter((r) => r.id !== id),
    });
    this.persist();
  }

  dismissResult(id: string) {
    this.set({ results: this.snap.results.filter((r) => r.id !== id) });
  }

  private ensureTimer() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (!this.snap.actions.some((a) => a.state === "waiting")) {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        return;
      }
      void this.flush();
    }, RETRY_MS);
  }

  start() {
    void this.loaded.then(() => {
      if (this.snap.actions.some((a) => a.state === "waiting")) {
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

/** A failed proof upload, carrying the HTTP status like an API refusal does. */
class ProofError extends Error {
  status = 0;
}

const Ctx = createContext<RiderQueue | null>(null);

/** Inside AuthProvider and QueryClientProvider; one queue per signed-in rider. */
export function RiderQueueProvider({ children }: { children: ReactNode }) {
  const { me, api, token } = useAuth();
  const userId = me?.id ?? null;
  const queryClient = useQueryClient();
  const queue = useMemo(
    () => (userId ? new RiderQueue(userId, api, token, queryClient) : null),
    [userId, api, token, queryClient],
  );

  useEffect(() => {
    if (!queue) return;
    queue.start();
    const app = AppState.addEventListener("change", (s) => {
      if (s === "active") void queue.flush();
    });
    // Keep the last jobs list on the phone, and treat a jobs load with no answer as "offline".
    const unsub = queryClient.getQueryCache().subscribe((e) => {
      if (e.type !== "updated" || e.query.queryKey[0] !== "rider" || e.query.queryKey[1] !== "jobs")
        return;
      if (e.action.type === "success") {
        queue.saveJobs(e.action.data);
        queue.setOffline(false);
      }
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

const EMPTY: Snapshot = { actions: [], results: [], offline: false, syncing: false };
const noop = () => () => undefined;

export function useRiderQueue() {
  const queue = useContext(Ctx);
  const snap = useSyncExternalStore(queue?.subscribe ?? noop, queue?.getSnapshot ?? (() => EMPTY));
  return { ...snap, queue };
}

/** Pending state of one job, from the actions still on the phone. */
export function pendingFor(actions: QueuedAction[], sellerOrderId: string) {
  const mine = actions.filter((a) => a.sellerOrderId === sellerOrderId);
  const waiting = <T extends RiderAction["type"]>(type: T) =>
    mine.find(
      (a): a is Extract<QueuedAction, { type: T }> => a.type === type && a.state === "waiting",
    );
  return {
    pickup: waiting("pickup"),
    deliver: waiting("deliver"),
    fail: waiting("fail"),
    proof: waiting("proof"),
    step: mine.find(
      (a): a is Extract<QueuedAction, { type: StepType }> =>
        isStep(a.type) && a.state === "waiting",
    ),
    refused: mine.filter((a) => a.state === "refused"),
  };
}
