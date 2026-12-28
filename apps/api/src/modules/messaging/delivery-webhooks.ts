import { createHmac, timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import { sql } from "drizzle-orm";
import { db as defaultDb, type Db } from "../../db";
import { noteSignal } from "../../lib/security-alerts";
import { env } from "../../env";

/**
 * Delivery receipts from MSG91 (SMS) and Meta (WhatsApp) (phase1plan.md 9.6). They mark each queued copy in
 * `notifications` as sent / delivered / read / failed, which is how an SMS fallback knows to stay quiet once the
 * WhatsApp copy was delivered. Plain Hono routes (raw body), checked by shared secret or signature.
 * With their keys blank the routes answer 404, as if they didn't exist. Payloads hold phone numbers: never logged.
 */

export type ReceiptStatus = "sent" | "delivered" | "read" | "failed";

const RANK = sql`case delivery_status when 'sent' then 1 when 'failed' then 2 when 'delivered' then 3 when 'read' then 4 else 0 end`;
const rankOf = (s: ReceiptStatus) => ({ sent: 1, failed: 2, delivered: 3, read: 4 })[s];

/**
 * Applies one receipt. Status only moves forward (sent → failed/delivered → read), so a repeated or late
 * receipt changes nothing: the webhook is idempotent. Returns how many rows changed.
 */
export async function applyReceipt(
  d: Db,
  channel: "sms" | "whatsapp",
  providerMessageId: string,
  status: ReceiptStatus,
  at: Date = new Date(),
): Promise<number> {
  const reached = status === "delivered" || status === "read";
  const r = await d.execute(sql`
    update notifications set delivery_status = ${status},
      delivered_at = case when ${reached} then coalesce(delivered_at, ${at.toISOString()}::timestamptz) else delivered_at end
    where provider_message_id = ${providerMessageId} and channel = ${channel} and ${RANK} < ${rankOf(status)}`);
  return r.rowCount ?? 0;
}

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

// MSG91 ------------------------------------------------------------------------------------------------

/** MSG91 report codes and words → our status. Anything else (queued, pending) is ignored. */
export function msg91Status(raw: unknown): ReceiptStatus | null {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (["1", "delivered", "delivrd", "success"].includes(s)) return "delivered";
  if (
    [
      "2",
      "9",
      "16",
      "17",
      "25",
      "26",
      "failed",
      "rejected",
      "rejectd",
      "undelivered",
      "undeliv",
      "expired",
      "ndnc",
    ].includes(s)
  )
    return "failed";
  if (["8", "sent", "submitted"].includes(s)) return "sent";
  return null;
}

/** Pulls (request id, status) pairs out of any of MSG91's report shapes (old `data`+`report[]`, new flat objects). */
export function msg91Receipts(payload: unknown): { id: string; status: ReceiptStatus }[] {
  const out: { id: string; status: ReceiptStatus }[] = [];
  const walk = (v: unknown, inheritedId: string | null, depth: number) => {
    if (depth > 5 || v == null) return;
    if (Array.isArray(v)) {
      for (const x of v.slice(0, 500)) walk(x, inheritedId, depth + 1);
      return;
    }
    if (typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    const idRaw = o.requestId ?? o.request_id ?? o.requestID ?? o.reqId;
    const id = typeof idRaw === "string" && idRaw ? idRaw.slice(0, 100) : inheritedId;
    const status = msg91Status(o.status ?? o.desc ?? o.description ?? o.eventName);
    if (
      id &&
      status &&
      (o.status !== undefined ||
        o.desc !== undefined ||
        o.description !== undefined ||
        o.eventName !== undefined)
    )
      out.push({ id, status });
    for (const key of ["data", "report", "reports"]) if (key in o) walk(o[key], id, depth + 1);
  };
  walk(payload, null, 0);
  return out;
}

/** POST /webhooks/msg91?secret=… (or header x-webhook-secret). */
export async function msg91Webhook(c: Context, d: Db = defaultDb): Promise<Response> {
  const secret = env.MSG91_WEBHOOK_SECRET;
  if (!secret) return c.json({ message: "Not found" }, 404);
  const given = c.req.query("secret") ?? c.req.header("x-webhook-secret") ?? "";
  const prev = env.MSG91_WEBHOOK_SECRET_PREVIOUS;
  const ok = [safeEqual(given, secret), prev ? safeEqual(given, prev) : false];
  if (!ok.some(Boolean)) {
    noteSignal(d, "webhook_bad_signature", "MSG91");
    return c.json({ message: "Unauthorized" }, 401);
  }
  const raw = await c.req.text();
  if (raw.length > 512 * 1024) return c.json({ message: "Too large" }, 413);
  let payload: unknown = null;
  try {
    payload = JSON.parse(raw);
  } catch {
    // Older MSG91 accounts post a form with the JSON in `data`.
    const data = new URLSearchParams(raw).get("data");
    try {
      payload = data ? JSON.parse(data) : null;
    } catch {
      payload = null;
    }
  }
  if (payload === null) return c.json({ message: "Unreadable report" }, 400);
  let updated = 0;
  for (const r of msg91Receipts(payload)) updated += await applyReceipt(d, "sms", r.id, r.status);
  return c.json({ ok: true, updated });
}

// WhatsApp (Meta Cloud API) ------------------------------------------------------------------------------

/** GET /webhooks/whatsapp: Meta's subscription check (hub.verify_token must match WHATSAPP_VERIFY_TOKEN). */
export function whatsappVerify(c: Context): Response {
  const token = env.WHATSAPP_VERIFY_TOKEN;
  if (!token || !env.WHATSAPP_APP_SECRET) return c.json({ message: "Not found" }, 404);
  if (
    c.req.query("hub.mode") === "subscribe" &&
    safeEqual(c.req.query("hub.verify_token") ?? "", token)
  )
    return c.text(c.req.query("hub.challenge") ?? "", 200);
  return c.json({ message: "Forbidden" }, 403);
}

/** Checks X-Hub-Signature-256 ("sha256=<hex HMAC of the raw body with the app secret>"). */
export function whatsappSignatureOk(
  raw: string,
  header: string | undefined,
  appSecret: string,
): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(raw).digest("hex");
  return safeEqual(header.slice(7), expected);
}

export function whatsappReceipts(
  payload: unknown,
): { id: string; status: ReceiptStatus; at: Date }[] {
  const out: { id: string; status: ReceiptStatus; at: Date }[] = [];
  const entries = (payload as { entry?: unknown })?.entry;
  if (!Array.isArray(entries)) return out;
  for (const e of entries.slice(0, 100)) {
    const changes = (e as { changes?: unknown })?.changes;
    if (!Array.isArray(changes)) continue;
    for (const ch of changes.slice(0, 100)) {
      const statuses = (ch as { value?: { statuses?: unknown } })?.value?.statuses;
      if (!Array.isArray(statuses)) continue;
      for (const s of statuses.slice(0, 500)) {
        const { id, status, timestamp } = (s ?? {}) as {
          id?: unknown;
          status?: unknown;
          timestamp?: unknown;
        };
        if (
          typeof id !== "string" ||
          !["sent", "delivered", "read", "failed"].includes(String(status))
        )
          continue;
        const secs = Number(timestamp);
        out.push({
          id: id.slice(0, 200),
          status: status as ReceiptStatus,
          at: Number.isFinite(secs) && secs > 0 ? new Date(secs * 1000) : new Date(),
        });
      }
    }
  }
  return out;
}

/** POST /webhooks/whatsapp: message status updates. */
export async function whatsappWebhook(c: Context, d: Db = defaultDb): Promise<Response> {
  const secret = env.WHATSAPP_APP_SECRET;
  if (!secret || !env.WHATSAPP_VERIFY_TOKEN) return c.json({ message: "Not found" }, 404);
  const raw = await c.req.text();
  if (raw.length > 512 * 1024) return c.json({ message: "Too large" }, 413);
  const sig = c.req.header("x-hub-signature-256");
  const prev = env.WHATSAPP_APP_SECRET_PREVIOUS;
  if (!whatsappSignatureOk(raw, sig, secret) && !(prev && whatsappSignatureOk(raw, sig, prev))) {
    noteSignal(d, "webhook_bad_signature", "WhatsApp");
    return c.json({ message: "Bad signature" }, 401);
  }
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return c.json({ message: "Unreadable" }, 400);
  }
  let updated = 0;
  for (const r of whatsappReceipts(payload))
    updated += await applyReceipt(d, "whatsapp", r.id, r.status, r.at);
  return c.json({ ok: true, updated });
}
