import { EventEmitter } from "node:events";
import { sql } from "drizzle-orm";
import type { OrderStatus } from "@toumun/domain";
import { db, type Tx } from "../db";

/**
 * Live order status for the tracking streams (GET /orders/:id/events, GET /track/:token/events).
 *
 * Published with Postgres NOTIFY inside the transaction that changes the status, so:
 *  - a stream never hears about a change that was rolled back, and hears it only once it is committed
 *    (the client re-reads the order on each event, so it always sees the new state);
 *  - changes made by any process (API, worker timeouts) reach every API process, with no extra service.
 * The Valkey client in lib/valkey.ts is request/response only (no pub/sub), and an in-process emitter
 * alone would miss the worker's changes, so NOTIFY is the bus. Each API process holds one LISTEN
 * connection and fans out in memory.
 */

const CHANNEL = "order_events";

export interface OrderEvent {
  orderId: string;
  sellerOrderId: string;
  status: OrderStatus;
  at: string;
}

/** Call inside the status-changing transaction: delivered to listeners only if it commits. */
export async function publishOrderEvent(tx: Tx, e: Omit<OrderEvent, "at">): Promise<void> {
  const payload: OrderEvent = { ...e, at: new Date().toISOString() };
  await tx.execute(sql`select pg_notify(${CHANNEL}, ${JSON.stringify(payload)})`);
}

const bus = new EventEmitter();
bus.setMaxListeners(0);

/** The parts of a pg PoolClient used here. */
interface ListenClient {
  query(text: string): Promise<unknown>;
  on(event: "notification", fn: (msg: { channel: string; payload?: string }) => void): unknown;
  on(event: "error", fn: (e: Error) => void): unknown;
  removeAllListeners(event: string): unknown;
  release(err?: Error | boolean): void;
}
let client: ListenClient | null = null;
let starting: Promise<void> | null = null;
let retryTimer: NodeJS.Timeout | null = null;

function onNotification(msg: { channel: string; payload?: string }) {
  if (msg.channel !== CHANNEL || !msg.payload) return;
  try {
    const e = JSON.parse(msg.payload) as OrderEvent;
    if (typeof e.orderId === "string") bus.emit(e.orderId, e);
  } catch {
    /* not ours */
  }
}

function drop(err?: unknown) {
  const c = client;
  client = null;
  starting = null;
  if (c) {
    c.removeAllListeners("notification");
    try {
      c.release(err instanceof Error ? err : true);
    } catch {
      /* already gone */
    }
  }
  // Reconnect while anyone is still watching an order.
  if (bus.eventNames().length > 0 && !retryTimer) {
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void ensureListening().catch(() => undefined);
    }, 2_000);
    retryTimer.unref();
  }
}

/** Opens the one LISTEN connection for this process (lazily, on the first stream). */
export function ensureListening(): Promise<void> {
  if (client) return Promise.resolve();
  if (starting) return starting;
  starting = (async () => {
    const c: ListenClient = await db.$client.connect();
    c.on("notification", onNotification);
    c.on("error", (e) => {
      console.warn("[order-events] listen connection lost:", e.message);
      drop(e);
    });
    try {
      // nosemgrep: neikart-no-raw-sql-building -- CHANNEL is a constant
      await c.query(`listen ${CHANNEL}`);
    } catch (e) {
      c.release(true);
      throw e;
    }
    client = c;
  })().catch((e: unknown) => {
    starting = null;
    throw e;
  });
  return starting;
}

/** Watch one order's events. Returns the unsubscribe function. */
export function subscribeOrder(orderId: string, fn: (e: OrderEvent) => void): () => void {
  bus.on(orderId, fn);
  return () => {
    bus.off(orderId, fn);
  };
}

/** Closes the LISTEN connection (tests, shutdown). */
export function stopListening() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  const c = client;
  client = null;
  starting = null;
  if (c) {
    c.removeAllListeners("notification");
    c.release();
  }
}
