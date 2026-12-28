import { randomUUID } from "node:crypto";
import type { Context } from "hono";
import { sql } from "drizzle-orm";
import sharp from "sharp";
import { hasRole } from "@toumun/auth";
import { auth } from "../../auth";
import { db } from "../../db";
import { requestHash } from "../../lib/idempotency";
import { putObject } from "../../lib/storage";

const MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED = new Set(["jpeg", "png", "webp", "heif"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^[A-Za-z0-9_-]{16,64}$/;
const recent = new Map<string, number[]>();

/**
 * POST /upload/proof (multipart: file, sellerOrderId, idempotencyKey?): the rider's proof-of-delivery photo.
 * Only the rider holding the delivery may send it. The photo can show the customer's door, so it goes to
 * private storage (never the public media area) and is re-encoded, which strips location and other metadata.
 * With an idempotency key, a replay from the rider app's offline queue returns the first answer and stores nothing.
 */
export async function uploadDeliveryProof(c: Context) {
  const session = await auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
  if (!session) return c.json({ message: "Please sign in again." }, 401);
  const u = await db.execute<{ role: string; banned: boolean }>(sql`select role, banned from users where id = ${session.user.id}`);
  if (!u.rows[0] || u.rows[0].banned || !hasRole(u.rows[0].role, "rider", "admin")) return c.json({ message: "Only riders can add delivery photos." }, 403);

  const now = Date.now();
  const mine = (recent.get(session.user.id) ?? []).filter((t) => now - t < 60_000);
  if (mine.length >= 20) return c.json({ message: "Too many photos at once. Wait a minute and try again." }, 429);
  recent.set(session.user.id, [...mine, now]);

  if (Number(c.req.header("content-length") ?? 0) > MAX_BYTES + 64 * 1024) return c.json({ message: "Photos must be under 8 MB." }, 413);
  const body = await c.req.parseBody();
  const sellerOrderId = String(body.sellerOrderId ?? "");
  const idemKey = body.idempotencyKey ? String(body.idempotencyKey) : null;
  if (!UUID.test(sellerOrderId)) return c.json({ message: "Delivery not found." }, 404);
  if (idemKey && !KEY.test(idemKey)) return c.json({ message: "Invalid sync key." }, 400);
  const file = body.file;
  if (!(file instanceof File)) return c.json({ message: "Take a photo to upload." }, 400);
  if (file.size > MAX_BYTES) return c.json({ message: "Photos must be under 8 MB." }, 413);

  const own = await db.execute(sql`
    select 1 from shipments where seller_order_id = ${sellerOrderId} and rider_user_id = ${session.user.id} and kind = 'forward'`);
  if (!own.rows[0]) return c.json({ message: "Delivery not found." }, 404);

  const fullKey = idemKey ? `rider.proof:${session.user.id}:${idemKey}` : null;
  const hash = requestHash({ sellerOrderId });
  if (fullKey) {
    const prev = await db.execute<{ request_hash: string; response: { mediaId: string } | null }>(sql`select request_hash, response from idempotency_keys where key = ${fullKey}`);
    const row = prev.rows[0];
    if (row?.response && row.request_hash === hash) return c.json(row.response);
    if (row && row.request_hash !== hash) return c.json({ message: "This action was already sent with different details." }, 409);
  }

  const input = Buffer.from(await file.arrayBuffer());
  let out: Buffer;
  try {
    const meta = await sharp(input, { limitInputPixels: 50_000_000 }).metadata();
    if (!meta.format || !ALLOWED.has(meta.format)) return c.json({ message: "Use a JPG, PNG or WebP photo." }, 415);
    out = await sharp(input, { limitInputPixels: 50_000_000 }).rotate().resize(1280, 1280, { fit: "inside", withoutEnlargement: true }).webp({ quality: 72 }).toBuffer();
  } catch {
    return c.json({ message: "That file isn't a photo we can read. Use JPG, PNG or WebP." }, 415);
  }

  const storageKey = `proof/${randomUUID()}.webp`;
  try {
    await putObject("kyc", storageKey, out, "image/webp");
  } catch (e) {
    console.error("uploadDeliveryProof: storage", e);
    return c.json({ message: "Couldn't save the photo. Please try again." }, 502);
  }

  const result = await db.transaction(async (tx) => {
    if (fullKey) {
      const fresh = await tx.execute(sql`
        insert into idempotency_keys (key, user_id, request_hash) values (${fullKey}, ${session.user.id}, ${hash})
        on conflict (key) do nothing returning key`);
      if (!fresh.rows[0]) {
        const prev = await tx.execute<{ response: { mediaId: string } | null }>(sql`select response from idempotency_keys where key = ${fullKey}`);
        if (prev.rows[0]?.response) return prev.rows[0].response;
      }
    }
    const m = await tx.execute<{ id: string }>(sql`
      insert into media (owner_type, owner_id, uploaded_by, storage_key, mime, bytes, status)
      values ('proof', ${sellerOrderId}, ${session.user.id}, ${storageKey}, 'image/webp', ${out.length}, 'ready') returning id`);
    const mediaId = m.rows[0]!.id;
    await tx.execute(sql`update shipments set proof_media_id = ${mediaId}, updated_at = now() where seller_order_id = ${sellerOrderId} and kind = 'forward'`);
    const response = { mediaId };
    if (fullKey) await tx.execute(sql`update idempotency_keys set response = ${JSON.stringify(response)}::jsonb where key = ${fullKey}`);
    return response;
  });
  return c.json(result);
}
