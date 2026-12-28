/**
 * Photos on reviews. A customer uploads them while writing a review of a delivered order item, then the
 * review (create or update) attaches them. Until attached, a photo's media row hangs off the order item
 * (owner_type 'review', owner_id = order item id); attaching moves it to the review (owner_id = review id).
 *
 * Photos are re-encoded (EXIF and location stripped) and kept in private storage. They are public only once
 * the review is published and the photo isn't hidden by an admin; until then only the author or an admin
 * can open them (GET /reviews/photo/:id).
 */
import { randomUUID } from "node:crypto";
import type { Context } from "hono";
import { sql } from "drizzle-orm";
import sharp from "sharp";
import { can } from "@toumun/auth";
import { MAX_REVIEW_PHOTOS } from "@toumun/domain";
import { auth } from "../../auth";
import { db, type Db, type Tx } from "../../db";
import { getObject, putObject } from "../../lib/storage";
import { badRequest } from "../../orpc";

const MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED = new Set(["jpeg", "png", "webp", "heif"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const recent = new Map<string, number[]>();

/**
 * POST /upload/review-photo (multipart: file, orderItemId). Only the customer who bought the item, once it
 * has been delivered. Returns { mediaId } to send with account.createReview / account.updateReview.
 */
export async function uploadReviewPhoto(c: Context) {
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
  const orderItemId = String(body.orderItemId ?? "");
  if (!UUID.test(orderItemId)) return c.json({ message: "Order item not found." }, 404);
  const file = body.file;
  if (!(file instanceof File)) return c.json({ message: "Choose a photo to upload." }, 400);
  if (file.size > MAX_BYTES) return c.json({ message: "Photos must be under 8 MB." }, 413);

  const own = await db.execute<{ delivered: boolean; n: number }>(sql`
    select so.delivered_at is not null as delivered,
      (select count(*)::int from media m where m.owner_type = 'review'
        and (m.owner_id = oi.id or m.owner_id = (select rv.id from reviews rv where rv.order_item_id = oi.id))) as n
    from order_items oi
    join seller_orders so on so.id = oi.seller_order_id
    join orders o on o.id = so.order_id
    join products p on p.id = oi.product_id
    where oi.id = ${orderItemId} and o.user_id = ${session.user.id} and p.deleted_at is null`);
  const item = own.rows[0];
  if (!item) return c.json({ message: "Order item not found." }, 404);
  if (!item.delivered)
    return c.json({ message: "You can add photos once this item has been delivered." }, 409);
  if (item.n >= MAX_REVIEW_PHOTOS * 3)
    return c.json({ message: "That's enough photos for this item." }, 429);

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

  const storageKey = `reviews/${randomUUID()}.webp`;
  try {
    await putObject("kyc", storageKey, out, "image/webp");
  } catch (e) {
    console.error("uploadReviewPhoto: storage", e);
    return c.json({ message: "Couldn't save the photo. Please try again." }, 502);
  }
  const m = await db.execute<{ id: string }>(sql`
    insert into media (owner_type, owner_id, uploaded_by, storage_key, mime, bytes, status)
    values ('review', ${orderItemId}, ${session.user.id}, ${storageKey}, 'image/webp', ${out.length}, 'ready') returning id`);
  return c.json({ mediaId: m.rows[0]!.id });
}

/**
 * Makes `photoIds` the review's photos, in that order. New ids must be this user's uploads for the review's
 * order item that aren't attached yet. Attached photos left out are removed, except ones an admin hid: those
 * stay (hidden) so a removal can't be undone by re-uploading through an edit. Hidden photos don't count
 * towards the cap.
 */
export async function setReviewPhotos(
  tx: Db | Tx,
  opts: { userId: string; reviewId: string; orderItemId: string; photoIds: string[] },
) {
  const ids = [...new Set(opts.photoIds)];
  if (ids.length > MAX_REVIEW_PHOTOS)
    throw badRequest(`You can add up to ${MAX_REVIEW_PHOTOS} photos.`);
  const found = ids.length
    ? await tx.execute<{ id: string; owner_id: string; status: string }>(sql`
        select id, owner_id, status from media
        where id = any(${`{${ids.join(",")}}`}::uuid[]) and owner_type = 'review' and uploaded_by = ${opts.userId}
          and owner_id in (${opts.orderItemId}, ${opts.reviewId})`)
    : { rows: [] };
  const byId = new Map(found.rows.map((r) => [r.id, r]));
  if (ids.some((id) => !byId.has(id)))
    throw badRequest("Some photos couldn't be found. Please add them again.");
  // A hidden photo can't be put back by listing it.
  const keep = ids.filter((id) => byId.get(id)!.status !== "hidden");
  await tx.execute(sql`
    delete from media where owner_type = 'review' and owner_id = ${opts.reviewId} and status <> 'hidden'
      and id <> all(${`{${keep.join(",")}}`}::uuid[])`);
  for (const [i, id] of keep.entries())
    await tx.execute(
      sql`update media set owner_id = ${opts.reviewId}, sort = ${i} where id = ${id}`,
    );
}

/** Photo ids per review, for lists. `publicOnly` leaves out hidden ones. */
export async function reviewPhotos(
  d: Db | Tx,
  reviewIds: string[],
  publicOnly: boolean,
): Promise<Map<string, { id: string; hidden: boolean }[]>> {
  const out = new Map<string, { id: string; hidden: boolean }[]>();
  if (!reviewIds.length) return out;
  const r = await d.execute<{ id: string; owner_id: string; status: string }>(sql`
    select id, owner_id, status from media
    where owner_type = 'review' and owner_id = any(${`{${reviewIds.join(",")}}`}::uuid[])
      and ${publicOnly ? sql`status = 'ready'` : sql`status in ('ready', 'hidden')`}
    order by sort, created_at`);
  for (const x of r.rows) {
    const list = out.get(x.owner_id) ?? [];
    list.push({ id: x.id, hidden: x.status === "hidden" });
    out.set(x.owner_id, list);
  }
  return out;
}

/**
 * GET /reviews/photo/:id. Public (cached for a few minutes) when the review is published and the photo isn't
 * hidden; otherwise only to the author or an admin, never cached. Anything else looks like a missing photo.
 */
export async function serveReviewPhoto(c: Context): Promise<Response> {
  const id = c.req.param("id") ?? "";
  if (!UUID.test(id)) return c.json({ message: "Not found" }, 404);
  const r = await db.execute<{
    storage_key: string;
    uploaded_by: string | null;
    status: string;
    review_status: string | null;
  }>(sql`
    select m.storage_key, m.uploaded_by, m.status, rv.status as review_status
    from media m left join reviews rv on rv.id = m.owner_id
    where m.id = ${id} and m.owner_type = 'review'`);
  const row = r.rows[0];
  if (!row) return c.json({ message: "Not found" }, 404);
  const isPublic = row.review_status === "published" && row.status === "ready";
  if (!isPublic) {
    const session = await auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
    if (!session || session.user.banned) return c.json({ message: "Not found" }, 404);
    const u = await db.execute<{ role: string }>(
      sql`select role from users where id = ${session.user.id}`,
    );
    const allowed = row.uploaded_by === session.user.id || can(u.rows[0]?.role ?? "", "care.manage");
    if (!allowed) return c.json({ message: "Not found" }, 404);
  }
  const file = await getObject("kyc", row.storage_key).catch(() => null);
  if (!file) return c.json({ message: "The photo is missing from storage." }, 404);
  return new Response(file.body, {
    headers: {
      "content-type": "image/webp",
      ...(file.size !== null ? { "content-length": String(file.size) } : {}),
      "cache-control": isPublic ? "public, max-age=300" : "private, no-store",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": isPublic ? "cross-origin" : "same-site",
    },
  });
}
