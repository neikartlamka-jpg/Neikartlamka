import { createHash, createHmac } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import type { Db, Tx } from "../db";
import { env } from "../env";

/**
 * The shareable order tracking link /track/<token> (phase3plan.md section 10: "the tracking link holds a long random
 * token stored hashed, shows no full address or phone, and expires 30 days after delivery").
 *
 *  - The token is an HMAC of the order id under the server secret (192 bits, base64url): unguessable, and the
 *    customer's own order page can show it again without it being stored anywhere.
 *  - The database keeps only its SHA-256 (orders.track_token), so a copy of the database opens no tracking pages.
 *  - A link stops working once every part of the order is finished (delivered, cancelled, refunded …) and nothing
 *    has changed for 30 days.
 *  - The page shows the order number, shops, status and the area name only (orders router `track`).
 */
export const TRACK_LINK_DAYS = 30;

export const trackTokenFor = (orderId: string): string =>
  createHmac("sha256", env.BETTER_AUTH_SECRET).update(`order-track:${orderId}`).digest("base64url").slice(0, 32);

export const trackTokenHash = (token: string): string => createHash("sha256").update(token).digest("hex");

/** Statuses after which nothing more happens to a part of an order (unless a return is asked for). */
const FINISHED = ["delivered", "rejected", "rto_delivered", "return_rejected", "refunded", "cancelled"] as const;

/** SQL: the order `o` still has a working tracking link. */
export const trackLinkLive = (orderAlias: string): SQL => sql`exists (
  select 1 from seller_orders so where so.order_id = ${sql.raw(orderAlias)}.id
    and (so.status not in (${sql.join(FINISHED.map((s) => sql`${s}`), sql`, `)})
      or greatest(so.updated_at, coalesce(so.delivered_at, so.updated_at)) > now() - make_interval(days => ${TRACK_LINK_DAYS})))`;

/**
 * The order's link token, making sure the stored hash matches it (orders from before hashing kept their old link's
 * hash until first shown).
 */
export async function ensureTrackToken(db: Db | Tx, orderId: string): Promise<string> {
  const token = trackTokenFor(orderId);
  const hash = trackTokenHash(token);
  await db.execute(sql`update orders set track_token = ${hash} where id = ${orderId} and track_token is distinct from ${hash}`);
  return token;
}
