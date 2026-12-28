import { sql } from "drizzle-orm";
import type { Db, Tx } from "../db";
import { env } from "../env";

/**
 * Expo push notifications for the customer and seller apps. The apps save their Expo push token in `devices`
 * after sign-in (account.devices.register); the worker sends queued `push` notifications here.
 * EXPO_ACCESS_TOKEN is only needed when "enhanced push security" is turned on in the Expo project.
 */

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
export const EXPO_TOKEN = /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,}\]$/;

/**
 * A new order rings with the seller app's own tone (phase1plan.md SA5, gaps SAP1): on Android through its
 * max-importance channel that plays it, on iOS as the push sound. Both names must match the seller app
 * (app.config.ts `sounds`, src/lib/push.ts channel). A new channel id, because Android never changes the
 * sound of a channel that already exists on a phone.
 */
export const NEW_ORDER_PUSH = { channelId: "new_order_ring", sound: "new_order.wav" } as const;

export interface PushMessage {
  title: string;
  body: string;
  /** Opened by the app when the notification is tapped. */
  data?: Record<string, string | null>;
  /** "new_orders": the seller app's loud new-order alert (NEW_ORDER_PUSH). Anything else: "orders". */
  channelId?: "orders" | "new_orders";
}

/** One message in Expo's push API format. */
export function expoMessage(to: string, msg: PushMessage) {
  const loud = msg.channelId === "new_orders";
  return {
    to,
    title: msg.title,
    body: msg.body,
    data: msg.data ?? {},
    sound: loud ? NEW_ORDER_PUSH.sound : "default",
    priority: "high",
    channelId: loud ? NEW_ORDER_PUSH.channelId : "orders",
  };
}

interface Ticket {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
}

/** Whether this person has any phone that can take a push. Used to decide if a push copy is worth queueing. */
export async function hasPushDevice(
  db: Db | Tx,
  userId: string,
  app?: "customer" | "seller",
): Promise<boolean> {
  const r = await db.execute<{ ok: boolean }>(sql`
    select exists(select 1 from devices where user_id = ${userId} and (${app ?? null}::text is null or app = ${app ?? null})) as ok`);
  return r.rows[0]?.ok ?? false;
}

/**
 * Sends one notification to every registered phone of a user (optionally only one app's phones).
 * Tokens Expo reports as DeviceNotRegistered (app uninstalled, notifications revoked) are deleted.
 * Returns how many phones accepted it. Throws when Expo itself can't be reached, so the worker marks it failed.
 */
export async function sendPushToUser(
  db: Db,
  userId: string,
  msg: PushMessage,
  app?: "customer" | "seller",
): Promise<number> {
  const r = await db.execute<{ push_token: string }>(sql`
    select push_token from devices where user_id = ${userId} and (${app ?? null}::text is null or app = ${app ?? null})`);
  const tokens = r.rows.map((d) => d.push_token).filter((t) => EXPO_TOKEN.test(t));
  if (!tokens.length) return 0;
  if (env.NODE_ENV === "test") {
    console.info(`[push:test] ${tokens.length} device(s) ${JSON.stringify(msg.title)}`);
    return tokens.length;
  }

  let accepted = 0;
  const dead: string[] = [];
  for (let i = 0; i < tokens.length; i += 100) {
    const batch = tokens.slice(i, i + 100);
    const res = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers: {
        accept: "application/json",
        "accept-encoding": "gzip, deflate",
        "content-type": "application/json",
        ...(env.EXPO_ACCESS_TOKEN ? { authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` } : {}),
      },
      body: JSON.stringify(batch.map((to) => expoMessage(to, msg))),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Expo push ${res.status}`);
    const out = (await res.json()) as { data?: Ticket[] };
    (out.data ?? []).forEach((t, j) => {
      if (t.status === "ok") accepted++;
      else if (t.details?.error === "DeviceNotRegistered") dead.push(batch[j]!);
      else console.warn("[push] ticket error", t.details?.error ?? t.message ?? "unknown");
    });
  }
  if (dead.length)
    await db.execute(
      sql`delete from devices where push_token = any(${`{${dead.join(",")}}`}::text[])`,
    );
  return accepted;
}
