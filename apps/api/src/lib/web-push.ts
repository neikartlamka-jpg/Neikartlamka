import { createRequire } from "node:module";
import { sql } from "drizzle-orm";
import type * as WebPushLib from "web-push";
import type { Db, Tx } from "../db";
import { env } from "../env";

/**
 * Browser push for the admin panel (AD1): the panel's service worker subscribes with the VAPID public key and
 * the subscription is kept in `devices` (app 'admin', platform 'web', the subscription JSON as push_token).
 * Expo tokens and these never mix: the app push sender only takes Expo tokens, and this only takes app 'admin'.
 * Off (and the panel's control hidden) until VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are set.
 */

// web-push is CommonJS whose named exports Node can't detect, so it is loaded as one object.
const webpush = createRequire(import.meta.url)("web-push") as typeof WebPushLib;

export const WEB_PUSH_APP = "admin";

export const webPushEnabled = () => Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
export const webPushPublicKey = () => (webPushEnabled() ? env.VAPID_PUBLIC_KEY! : null);

export interface WebPushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Push services the browsers use (Chrome/Edge/Samsung, Firefox, Safari, old Edge). Nothing else is ever called. */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];

export function isPushServiceUrl(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && !u.port && PUSH_HOSTS.some((h) => h.test(u.hostname));
  } catch {
    return false;
  }
}

/** The stored form: always the same JSON for the same subscription, so saving it twice keeps one row. */
const toToken = (s: WebPushSubscription) =>
  JSON.stringify({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } });

function fromToken(token: string): WebPushSubscription | null {
  try {
    const s = JSON.parse(token) as Partial<WebPushSubscription>;
    return typeof s.endpoint === "string" && s.keys?.p256dh && s.keys.auth
      ? { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }
      : null;
  } catch {
    return null;
  }
}

/** Rows of admin browser subscriptions for an endpoint (few per install: one per staff browser). */
async function rowsForEndpoint(db: Db | Tx, endpoint: string) {
  const r = await db.execute<{ id: string; push_token: string }>(
    sql`select id, push_token from devices where app = ${WEB_PUSH_APP}`,
  );
  return r.rows.filter((d) => fromToken(d.push_token)?.endpoint === endpoint).map((d) => d.id);
}

/** Saves this browser for this staff member. A browser belongs to whoever turned alerts on last. */
export async function saveWebPushSubscription(
  db: Db,
  userId: string,
  sub: WebPushSubscription,
): Promise<void> {
  const token = toToken(sub);
  await db.transaction(async (tx) => {
    const stale = await rowsForEndpoint(tx, sub.endpoint);
    if (stale.length)
      await tx.execute(
        sql`delete from devices where id = any(${`{${stale.join(",")}}`}::uuid[]) and push_token <> ${token}`,
      );
    await tx.execute(sql`
      insert into devices (user_id, push_token, platform, app)
      values (${userId}, ${token}, 'web', ${WEB_PUSH_APP})
      on conflict (push_token) do update set user_id = excluded.user_id, last_seen_at = now()`);
  });
}

/** Turns alerts off for this browser (only the staff member's own row). */
export async function removeWebPushSubscription(
  db: Db,
  userId: string,
  endpoint: string,
): Promise<void> {
  const ids = await rowsForEndpoint(db, endpoint);
  if (ids.length)
    await db.execute(
      sql`delete from devices where id = any(${`{${ids.join(",")}}`}::uuid[]) and user_id = ${userId}`,
    );
}

/** Whether a staff member has any browser to push to. */
export async function hasWebPush(db: Db | Tx, userId: string): Promise<boolean> {
  const r = await db.execute<{ ok: boolean }>(
    sql`select exists(select 1 from devices where user_id = ${userId} and app = ${WEB_PUSH_APP}) as ok`,
  );
  return r.rows[0]?.ok ?? false;
}

/** The VAPID contact: VAPID_SUBJECT, else the admin site when it is https, else the From address. */
function vapidSubject(): string {
  if (env.VAPID_SUBJECT) return env.VAPID_SUBJECT;
  const admin = new URL(env.ADMIN_URL);
  if (admin.protocol === "https:") return admin.origin;
  const from = /<([^>]+)>/.exec(env.EMAIL_FROM)?.[1] ?? env.EMAIL_FROM;
  return `mailto:${from.trim()}`;
}

export interface WebPushMessage {
  title: string;
  body: string;
  /** Admin panel path the notification opens (without the hidden base path), e.g. "/orders/…". */
  href: string | null;
  /** Same tag → a newer alert replaces the older one instead of stacking. */
  tag?: string;
}

/**
 * Sends to every browser a staff member turned alerts on in. Subscriptions the push service reports gone
 * (404/410: alerts turned off in the browser, site data cleared) are deleted. Returns how many accepted it;
 * throws when none did and one failed for another reason, so the worker marks the notification failed.
 */
export async function sendWebPushToUser(
  db: Db,
  userId: string,
  msg: WebPushMessage,
): Promise<number> {
  if (!webPushEnabled()) return 0;
  const r = await db.execute<{ id: string; push_token: string }>(
    sql`select id, push_token from devices where user_id = ${userId} and app = ${WEB_PUSH_APP}`,
  );
  const subs = r.rows
    .map((d) => ({ id: d.id, sub: fromToken(d.push_token) }))
    .filter((d): d is { id: string; sub: WebPushSubscription } =>
      Boolean(d.sub && isPushServiceUrl(d.sub.endpoint)),
    );
  if (!subs.length) return 0;
  if (env.NODE_ENV === "test") {
    console.info(`[webpush:test] ${subs.length} browser(s) ${JSON.stringify(msg.title)}`);
    return subs.length;
  }
  const payload = JSON.stringify({
    title: msg.title,
    body: msg.body,
    href: msg.href,
    tag: msg.tag ?? null,
  });
  const options = {
    vapidDetails: {
      subject: vapidSubject(),
      publicKey: env.VAPID_PUBLIC_KEY!,
      privateKey: env.VAPID_PRIVATE_KEY!,
    },
    TTL: 60 * 60,
    urgency: "high" as const,
    timeout: 10_000,
  };
  let accepted = 0;
  let failure: unknown = null;
  const dead: string[] = [];
  for (const { id, sub } of subs) {
    try {
      await webpush.sendNotification(sub, payload, options);
      accepted++;
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) dead.push(id);
      else {
        failure = e;
        // The endpoint is a capability URL: only the push service's host is logged.
        console.warn("[webpush] send failed", new URL(sub.endpoint).host, status ?? "no status");
      }
    }
  }
  if (dead.length)
    await db.execute(sql`delete from devices where id = any(${`{${dead.join(",")}}`}::uuid[])`);
  if (!accepted && failure)
    throw new Error(
      `Web push failed: ${failure instanceof Error ? failure.message.slice(0, 200) : "unknown error"}`,
    );
  return accepted;
}
