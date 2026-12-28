import { randomUUID } from "node:crypto";
import type { Context } from "hono";
import { sql } from "drizzle-orm";
import sharp from "sharp";
import { sellerCan } from "@toumun/contracts";
import { auth } from "../../auth";
import { db } from "../../db";
import { putObject } from "../../lib/storage";

const MAX_BYTES = 8 * 1024 * 1024;
/** All photos the shop may add across one dispute. */
const MAX_PER_DISPUTE = 12;
const ALLOWED = new Set(["jpeg", "png", "webp", "heif"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const recent = new Map<string, number[]>();

/**
 * POST /upload/dispute-photo (multipart: file, ticketId): the shop's evidence photo for an open dispute (a packing
 * photo, the parcel as it left). Only members of the disputed order's shop whose role can open orders. Stored like
 * return photos (private storage, re-encoded so location and other metadata are stripped, owner = the seller order),
 * so GET /returns/photo/:id serves it to that shop's order staff and NEIKart staff. It joins the thread when the
 * reply that carries it is sent (seller.disputes.reply).
 */
export async function uploadDisputePhoto(c: Context) {
  const session = await auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
  if (!session) return c.json({ message: "Please sign in again." }, 401);
  if (session.user.banned) return c.json({ message: "This account is blocked. Please contact support." }, 403);

  const now = Date.now();
  const mine = (recent.get(session.user.id) ?? []).filter((t) => now - t < 60_000);
  if (mine.length >= 15) return c.json({ message: "Too many photos at once. Wait a minute and try again." }, 429);
  recent.set(session.user.id, [...mine, now]);

  if (Number(c.req.header("content-length") ?? 0) > MAX_BYTES + 64 * 1024)
    return c.json({ message: "Photos must be under 8 MB." }, 413);
  const body = await c.req.parseBody();
  const ticketId = String(body.ticketId ?? "");
  if (!UUID.test(ticketId)) return c.json({ message: "Dispute not found." }, 404);
  const file = body.file;
  if (!(file instanceof File)) return c.json({ message: "Choose a photo to upload." }, 400);
  if (file.size > MAX_BYTES) return c.json({ message: "Photos must be under 8 MB." }, 413);

  const r = await db.execute<{ status: string; seller_order_id: string; member_role: string | null; n: number }>(sql`
    select t.status, t.seller_order_id,
      (select sm.role from seller_members sm where sm.seller_id = st.seller_id and sm.user_id = ${session.user.id}) as member_role,
      (select count(*)::int from media md where md.owner_type = 'return' and md.owner_id = t.seller_order_id
        and md.uploaded_by in (select user_id from seller_members where seller_id = st.seller_id)) as n
    from support_tickets t join seller_orders so on so.id = t.seller_order_id join stores st on st.id = so.store_id
    where t.id = ${ticketId} and t.kind = 'dispute'
      and not exists (select 1 from sellers pse where pse.id = st.seller_id and pse.is_platform_owned)`);
  const t = r.rows[0];
  if (!t || !sellerCan(t.member_role, "orders")) return c.json({ message: "Dispute not found." }, 404);
  if (t.status !== "open" && t.status !== "acknowledged")
    return c.json({ message: "This dispute has been decided, so photos can't be added." }, 409);
  if (t.n >= MAX_PER_DISPUTE) return c.json({ message: "That's enough photos for this dispute." }, 429);

  const input = Buffer.from(await file.arrayBuffer());
  let out: Buffer;
  try {
    const meta = await sharp(input, { limitInputPixels: 50_000_000 }).metadata();
    if (!meta.format || !ALLOWED.has(meta.format)) return c.json({ message: "Use a JPG, PNG or WebP photo." }, 415);
    out = await sharp(input, { limitInputPixels: 50_000_000 })
      .rotate()
      .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 76 })
      .toBuffer();
  } catch {
    return c.json({ message: "That file isn't a photo we can read. Use JPG, PNG or WebP." }, 415);
  }

  const storageKey = `returns/${randomUUID()}.webp`;
  try {
    await putObject("kyc", storageKey, out, "image/webp");
  } catch (e) {
    console.error("uploadDisputePhoto: storage", e instanceof Error ? e.message : e);
    return c.json({ message: "Couldn't save the photo. Please try again." }, 502);
  }
  const m = await db.execute<{ id: string }>(sql`
    insert into media (owner_type, owner_id, uploaded_by, storage_key, mime, bytes, status)
    values ('return', ${t.seller_order_id}, ${session.user.id}, ${storageKey}, 'image/webp', ${out.length}, 'ready') returning id`);
  return c.json({ mediaId: m.rows[0]!.id });
}
