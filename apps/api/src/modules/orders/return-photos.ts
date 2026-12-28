import { randomUUID } from "node:crypto";
import type { Context } from "hono";
import { sql } from "drizzle-orm";
import sharp from "sharp";
import { can } from "@toumun/auth";
import { MAX_RETURN_PHOTOS } from "@toumun/domain";
import { sellerCan } from "@toumun/contracts";
import { auth } from "../../auth";
import { db } from "../../db";
import { freshSession, staffHttpSession } from "../../lib/staff-http";
import { getObject, putObject } from "../../lib/storage";

const MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED = new Set(["jpeg", "png", "webp", "heif"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const recent = new Map<string, number[]>();

/**
 * POST /upload/return-photo (multipart: file, sellerOrderId): a photo for a return request.
 * Only the customer who placed the order, only while it is delivered and not yet returned. Photos can show
 * the inside of someone's home, so they go to private storage (like delivery proof) and are re-encoded,
 * which strips location and other metadata. They are read back only through GET /returns/photo/:id.
 */
export async function uploadReturnPhoto(c: Context) {
  const session = await auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
  if (!session) return c.json({ message: "Please sign in again." }, 401);
  if (session.user.banned)
    return c.json({ message: "This account is blocked. Please contact support." }, 403);

  const now = Date.now();
  const mine = (recent.get(session.user.id) ?? []).filter((t) => now - t < 60_000);
  if (mine.length >= 15)
    return c.json({ message: "Too many photos at once. Wait a minute and try again." }, 429);
  recent.set(session.user.id, [...mine, now]);

  if (Number(c.req.header("content-length") ?? 0) > MAX_BYTES + 64 * 1024)
    return c.json({ message: "Photos must be under 8 MB." }, 413);
  const body = await c.req.parseBody();
  const sellerOrderId = String(body.sellerOrderId ?? "");
  if (!UUID.test(sellerOrderId)) return c.json({ message: "Order not found." }, 404);
  const file = body.file;
  if (!(file instanceof File)) return c.json({ message: "Choose a photo to upload." }, 400);
  if (file.size > MAX_BYTES) return c.json({ message: "Photos must be under 8 MB." }, 413);

  const own = await db.execute<{ status: string; n: number }>(sql`
    select so.status, (select count(*)::int from media where owner_type = 'return' and owner_id = so.id) as n
    from seller_orders so join orders o on o.id = so.order_id where so.id = ${sellerOrderId} and o.user_id = ${session.user.id}`);
  const so = own.rows[0];
  if (!so) return c.json({ message: "Order not found." }, 404);
  if (so.status !== "delivered")
    return c.json({ message: "Photos can be added only while asking for a return." }, 409);
  if (so.n >= MAX_RETURN_PHOTOS * 3)
    return c.json({ message: "That's enough photos for this order." }, 429);

  const input = Buffer.from(await file.arrayBuffer());
  let out: Buffer;
  try {
    const meta = await sharp(input, { limitInputPixels: 50_000_000 }).metadata();
    if (!meta.format || !ALLOWED.has(meta.format))
      return c.json({ message: "Use a JPG, PNG or WebP photo." }, 415);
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
    console.error("uploadReturnPhoto: storage", e);
    return c.json({ message: "Couldn't save the photo. Please try again." }, 502);
  }
  const m = await db.execute<{ id: string }>(sql`
    insert into media (owner_type, owner_id, uploaded_by, storage_key, mime, bytes, status)
    values ('return', ${sellerOrderId}, ${session.user.id}, ${storageKey}, 'image/webp', ${out.length}, 'ready') returning id`);
  return c.json({ mediaId: m.rows[0]!.id });
}

/**
 * GET /returns/photo/:id: a return photo, to the customer who sent it, staff of that shop whose role can open
 * orders (owner, manager, packer), or a NEIKart admin. Never cached.
 */
export async function serveReturnPhoto(c: Context): Promise<Response> {
  const session = await freshSession(c);
  if (!session) return c.json({ message: "Please sign in again." }, 401);
  const id = c.req.param("id") ?? "";
  if (!UUID.test(id)) return c.json({ message: "Not found" }, 404);
  const r = await db.execute<{
    storage_key: string;
    uploaded_by: string;
    seller_id: string;
    role: string;
    banned: boolean;
    member_role: string | null;
  }>(sql`
    select m.storage_key, m.uploaded_by, so.seller_id, u.role, u.banned,
      (select sm.role from seller_members sm where sm.seller_id = so.seller_id and sm.user_id = u.id) as member_role
    from media m join seller_orders so on so.id = m.owner_id join users u on u.id = ${session.user.id}
    where m.id = ${id} and m.owner_type = 'return'`);
  const row = r.rows[0];
  if (!row || row.banned) return c.json({ message: "Not found" }, 404);
  // NEIKart staff go through the same check as requireStaff (second step, session limits, orders.view).
  const allowed =
    row.uploaded_by === session.user.id ||
    sellerCan(row.member_role, "orders") ||
    (can(row.role, "orders.view") && (await staffHttpSession(c, db, "orders.view", session)).ok);
  if (!allowed) return c.json({ message: "Not found" }, 404);
  const file = await getObject("kyc", row.storage_key).catch(() => null);
  if (!file) return c.json({ message: "The photo is missing from storage." }, 404);
  return new Response(file.body, {
    headers: {
      "content-type": "image/webp",
      ...(file.size !== null ? { "content-length": String(file.size) } : {}),
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "same-site",
    },
  });
}
