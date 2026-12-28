import type { Context } from "hono";
import { streamSSE, type SSEStreamingApi } from "hono/streaming";
import { sql } from "drizzle-orm";
import { CUSTOMER_STATUS_LABEL, timelineStep } from "@toumun/domain";
import { auth } from "../../auth";
import { db } from "../../db";
import { ensureListening, subscribeOrder, type OrderEvent } from "../../lib/order-events";
import { requestIp } from "../../lib/client-ip";
import { trackLinkLive, trackTokenHash } from "../../lib/track-token";

/**
 * Live order tracking over Server-Sent Events.
 *  - GET /orders/:id/events: the signed-in customer who owns the order (cookie on the web, bearer token in the app).
 *  - GET /track/:token/events: the secret guest tracking link. Sends status only: no name, phone, address or items.
 * Each event says which part changed and its new status; clients re-read the order for the rest.
 * A comment line every 25 s keeps proxies from closing the stream; streams end after 30 minutes and the
 * browser reconnects on its own (which re-checks the session).
 */

export const HEARTBEAT_MS = 25_000;
const MAX_LIFETIME_MS = 30 * 60_000;
const MAX_PER_USER = 4;
const MAX_PER_TOKEN = 4;
const MAX_PER_IP = 12;
const MAX_TOTAL = 2_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

const open = new Map<string, number>();
let total = 0;

/** Takes a slot for each key, or none if any key (or the process) is full. */
function take(keys: [string, number][]): (() => void) | null {
  if (total >= MAX_TOTAL) return null;
  for (const [k, max] of keys) if ((open.get(k) ?? 0) >= max) return null;
  for (const [k] of keys) open.set(k, (open.get(k) ?? 0) + 1);
  total++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    total--;
    for (const [k] of keys) {
      const n = (open.get(k) ?? 1) - 1;
      if (n <= 0) open.delete(k);
      else open.set(k, n);
    }
  };
}

const clientIp = (c: Context) => (requestIp(c) ?? "local");

/** Runs one stream: hello, events for `orderId` mapped by `shape`, heartbeats, cleanup on disconnect. */
function runStream(c: Context, orderId: string, release: () => void, shape: (e: OrderEvent) => Record<string, unknown> | null) {
  c.header("X-Accel-Buffering", "no");
  return streamSSE(c, async (stream: SSEStreamingApi) => {
    let unsubscribe: (() => void) | null = null;
    let heartbeat: NodeJS.Timeout | null = null;
    let lifetime: NodeJS.Timeout | null = null;
    const done = new Promise<void>((resolve) => {
      stream.onAbort(() => resolve());
      c.req.raw.signal.addEventListener("abort", () => resolve(), { once: true });
      lifetime = setTimeout(resolve, MAX_LIFETIME_MS);
    });
    try {
      let seq = 0;
      unsubscribe = subscribeOrder(orderId, (e) => {
        const data = shape(e);
        if (!data) return;
        void stream.writeSSE({ event: "status", id: String(++seq), data: JSON.stringify(data) });
      });
      await ensureListening();
      // The client may connect after a change it missed: "ready" tells it to re-read once, then wait for events.
      await stream.writeSSE({ event: "ready", data: JSON.stringify({ heartbeatMs: HEARTBEAT_MS }), retry: 5_000 });
      heartbeat = setInterval(() => void stream.write(": ping\n\n"), HEARTBEAT_MS);
      await done;
    } catch (e) {
      console.warn("[order-events] stream failed:", e instanceof Error ? e.message : e);
      await stream.writeSSE({ event: "unavailable", data: "{}" }).catch(() => undefined);
    } finally {
      unsubscribe?.();
      if (heartbeat) clearInterval(heartbeat);
      if (lifetime) clearTimeout(lifetime);
      release();
    }
  });
}

/** GET /orders/:id/events — the order's own customer only. */
export async function customerOrderEvents(c: Context) {
  const id = c.req.param("id") ?? "";
  const session = await auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
  if (!session) return c.json({ message: "Please sign in to continue." }, 401);
  if (session.user.banned) return c.json({ message: "This account is blocked. Please contact support." }, 403);
  if (!UUID.test(id)) return c.json({ message: "Order not found." }, 404);
  const r = await db.execute<{ user_id: string | null }>(sql`select user_id from orders where id = ${id}`);
  const row = r.rows[0];
  if (!row) return c.json({ message: "Order not found." }, 404);
  if (row.user_id !== session.user.id) return c.json({ message: "This order belongs to another account." }, 403);

  const release = take([[`u:${session.user.id}`, MAX_PER_USER]]);
  if (!release) return c.json({ message: "Too many open order pages. Close one and try again." }, 429);
  return runStream(c, id, release, (e) => ({
    sellerOrderId: e.sellerOrderId,
    status: e.status,
    statusLabel: CUSTOMER_STATUS_LABEL[e.status],
    step: timelineStep(e.status),
    at: e.at,
  }));
}

/** GET /track/:token/events — the guest tracking link. Status only, keyed by the public part number. */
export async function guestTrackEvents(c: Context) {
  const token = c.req.param("token") ?? "";
  if (!TOKEN.test(token)) return c.json({ message: "Order not found." }, 404);
  const o = await db.execute<{ id: string }>(
    sql`select o.id from orders o where o.track_token = ${trackTokenHash(token)} and ${trackLinkLive("o")}`,
  );
  const orderId = o.rows[0]?.id;
  if (!orderId) return c.json({ message: "Order not found." }, 404);
  const parts = await db.execute<{ id: string; sub_order_no: string }>(sql`select id, sub_order_no from seller_orders where order_id = ${orderId}`);
  const subOrderNo = new Map(parts.rows.map((p) => [p.id, p.sub_order_no]));

  const release = take([
    [`t:${orderId}`, MAX_PER_TOKEN],
    [`ip:${clientIp(c)}`, MAX_PER_IP],
  ]);
  if (!release) return c.json({ message: "Too many open tracking pages. Close one and try again." }, 429);
  return runStream(c, orderId, release, (e) => {
    const no = subOrderNo.get(e.sellerOrderId);
    if (!no) return null;
    return { subOrderNo: no, status: e.status, statusLabel: CUSTOMER_STATUS_LABEL[e.status], step: timelineStep(e.status), at: e.at };
  });
}

/** Open streams right now (tests and health checks). */
export const openStreamCount = () => total;
