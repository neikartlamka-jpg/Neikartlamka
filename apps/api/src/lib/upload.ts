import { randomUUID } from "node:crypto";
import type { Context } from "hono";
import { sql } from "drizzle-orm";
import sharp from "sharp";
import { isStaff, rolesOf } from "@toumun/auth";
import { BANNER_IMAGE } from "@toumun/contracts";
import { auth } from "../auth";
import { db } from "../db";
import { encodeBlurhash } from "./blurhash";
import { putObject } from "./storage";
import { staffHttpSession } from "./staff-http";

const MAX_BYTES = 8 * 1024 * 1024;
const SIZES = [200, 400, 800, 1600] as const;
/** The rendition social cards read (apps/web lib/seo imageUrl default). */
const JPEG_SIZE = 800;
const ALLOWED = new Set(["jpeg", "png", "webp", "heif", "avif"]);
const recent = new Map<string, number[]>();

/**
 * Product photo upload for sellers. The original is never stored: it is decoded and
 * re-encoded into square WebP/AVIF sizes (plus one JPEG for social cards), which strips metadata and anything hidden in the file.
 */
export async function uploadImage(c: Context) {
  const session = await auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
  if (!session) return c.json({ message: "Please sign in again." }, 401);
  const u = await db.execute<{ role: string; banned: boolean }>(sql`select role, banned from users where id = ${session.user.id}`);
  const role = u.rows[0]?.role;
  if (!u.rows[0] || u.rows[0].banned) return c.json({ message: "Only shops can upload photos." }, 403);
  // Home banners (admin Website → Banners, phase2plan.md 4.10) and staff product photos (own store, catalogue): the
  // same check as requireStaff (live admin session, second step done, idle/absolute limits, permission), like
  // lib/kyc-upload.ts. A shop's own photos keep the shop check.
  const banner = c.req.query("kind") === "banner";
  if (banner || (!rolesOf(role).includes("seller") && isStaff(role))) {
    const me = await staffHttpSession(c, db, banner ? "marketing.manage" : "catalog.manage");
    if (!me.ok)
      return c.json(
        { message: me.status === 403 ? (banner ? "Only the marketing team can upload banners." : "Only shops can upload photos.") : me.message },
        me.status,
      );
  } else if (!rolesOf(role).includes("seller")) return c.json({ message: "Only shops can upload photos." }, 403);

  const now = Date.now();
  const mine = (recent.get(session.user.id) ?? []).filter((t) => now - t < 60_000);
  if (mine.length >= 30) return c.json({ message: "Too many photos at once. Wait a minute and try again." }, 429);
  recent.set(session.user.id, [...mine, now]);

  if (Number(c.req.header("content-length") ?? 0) > MAX_BYTES + 64 * 1024) return c.json({ message: "Photos must be under 8 MB." }, 413);
  const body = await c.req.parseBody();
  const file = body.file;
  if (!(file instanceof File)) return c.json({ message: "Choose a photo to upload." }, 400);
  if (file.size > MAX_BYTES) return c.json({ message: "Photos must be under 8 MB." }, 413);

  const input = Buffer.from(await file.arrayBuffer());
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
  try {
    meta = await sharp(input, { limitInputPixels: 50_000_000 }).metadata();
  } catch {
    return c.json({ message: "That file isn't a photo we can read. Use JPG, PNG or WebP." }, 415);
  }
  if (!meta.format || !ALLOWED.has(meta.format)) return c.json({ message: "Use a JPG, PNG or WebP photo." }, 415);
  // Home banners: a wide photo, cut to 3 : 1, within the size budget.
  if (banner) {
    if (file.size > BANNER_IMAGE.maxBytes) return c.json({ message: "Banner photos must be under 3 MB. Save it smaller (JPG or WebP) and try again." }, 413);
    const w = meta.width ?? 0;
    const h = meta.height ?? 0;
    if (w < BANNER_IMAGE.minWidth || h < BANNER_IMAGE.minHeight)
      return c.json({ message: `Banner photos must be at least ${BANNER_IMAGE.minWidth} × ${BANNER_IMAGE.minHeight} pixels. This one is ${w} × ${h}.` }, 400);
    const ratio = w / h;
    if (ratio < 2.5 || ratio > 3.5) return c.json({ message: "Banner photos must be wide, about 3 : 1 (for example 1800 × 600)." }, 400);
  } else if ((meta.width ?? 0) < 400 || (meta.height ?? 0) < 400) return c.json({ message: "This photo is too small. Use one at least 400 × 400 pixels." }, 400);

  const key = `u/${randomUUID()}`;
  try {
    for (const size of SIZES) {
      const base = sharp(input, { limitInputPixels: 50_000_000 }).rotate().resize(size, banner ? Math.round(size / BANNER_IMAGE.ratio) : size, { fit: "cover", position: "attention" });
      await putObject("media", `${key}/${size}.webp`, await base.clone().webp({ quality: 78 }).toBuffer(), "image/webp");
      await putObject("media", `${key}/${size}.avif`, await base.clone().avif({ quality: 52 }).toBuffer(), "image/avif");
      // Social cards (next/og) can't draw WebP/AVIF, so the card size also gets a JPEG.
      if (size === JPEG_SIZE) {
        await putObject("media", `${key}/${size}.jpg`, await base.clone().flatten({ background: "#ffffff" }).jpeg({ quality: 80, mozjpeg: true }).toBuffer(), "image/jpeg");
      }
    }
  } catch (e) {
    console.error("uploadImage: storage", e);
    return c.json({ message: "Couldn't save the photo. Please try again." }, 502);
  }
  // Placeholder while the photo loads (P15): BlurHash of a 32 × 32 copy, same crop as the sizes above.
  let blurhash: string | null = null;
  try {
    const { data, info } = await sharp(input, { limitInputPixels: 50_000_000 })
      .rotate()
      .resize(32, banner ? 11 : 32, { fit: "cover", position: "attention" })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    blurhash = encodeBlurhash(data, info.width, info.height, 4, 4);
  } catch (e) {
    // A missing placeholder never fails the upload.
    console.warn("uploadImage: blurhash", e instanceof Error ? e.message : "unknown error");
  }
  await db.execute(sql`
    insert into media (owner_type, uploaded_by, storage_key, mime, width, height, bytes, status, blurhash)
    values (${banner ? "banner" : "product"}, ${session.user.id}, ${key}, 'image/webp', 1600, ${banner ? Math.round(1600 / BANNER_IMAGE.ratio) : 1600}, ${file.size}, 'ready', ${blurhash})`);
  return c.json({ key });
}
