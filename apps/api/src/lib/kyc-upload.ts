import { createHash, randomUUID } from "node:crypto";
import type { Context } from "hono";
import { sql } from "drizzle-orm";
import sharp from "sharp";
import { KYC_DOC_TYPES, type KycDocType } from "@toumun/contracts";
import { auth } from "../auth";
import { db } from "../db";
import { audit } from "../modules/admin/audit";
import { putObject } from "./storage";
import { staffHttpSession } from "./staff-http";
import { requestIp } from "./client-ip";
import { scanBuffer, virusScanEnabled } from "./virus-scan";

const MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_FORMATS = new Set(["jpeg", "png", "webp", "heif"]);
const recent = new Map<string, number[]>();

/**
 * Seller papers (PAN, address proof, shop photo). Files go to private storage (KYC_DIR or the private
 * S3_KYC_BUCKET); staff read them only through /admin/kyc/:id. Images are re-encoded, PDFs are checked by signature.
 */
export async function uploadKycDocument(c: Context) {
  const session = await auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
  if (!session) return c.json({ message: "Please sign in again." }, 401);
  // Staff registering a shop for its owner ("Register a seller", phase2plan.md 4.2) upload with ?sellerId=.
  const forSeller = c.req.query("sellerId") ?? null;
  let staffRole: string | null = null;
  let seller: { id: string; status: string } | undefined;
  if (forSeller) {
    // Same check as requireStaff: live admin session with the second step (no cookie cache), sellers.review.
    const me = await staffHttpSession(c, db, "sellers.review");
    if (!me.ok)
      return c.json({ message: me.status === 403 ? "Only staff who review sellers can add a seller's papers." : me.message }, me.status);
    if (!/^[0-9a-f-]{36}$/i.test(forSeller)) return c.json({ message: "Not found" }, 404);
    staffRole = me.role;
    const s = await db.execute<{ id: string; status: string }>(sql`select id, status from sellers where id = ${forSeller} and not is_platform_owned`);
    seller = s.rows[0];
    if (!seller) return c.json({ message: "Not found" }, 404);
    if (!["draft", "needs_changes", "kyc_pending"].includes(seller.status)) return c.json({ message: "Papers can only be added before the shop is approved." }, 409);
  } else {
    const s = await db.execute<{ id: string; status: string }>(sql`select id, status from sellers where owner_user_id = ${session.user.id}`);
    seller = s.rows[0];
    if (!seller) return c.json({ message: "Fill in your business details first." }, 400);
    if (seller.status !== "draft" && seller.status !== "needs_changes") return c.json({ message: "Documents can't be changed while your shop is under review." }, 409);
  }

  const now = Date.now();
  const mine = (recent.get(session.user.id) ?? []).filter((t) => now - t < 60_000);
  if (mine.length >= 12) return c.json({ message: "Too many uploads at once. Wait a minute and try again." }, 429);
  recent.set(session.user.id, [...mine, now]);

  if (Number(c.req.header("content-length") ?? 0) > MAX_BYTES + 64 * 1024) return c.json({ message: "Files must be under 5 MB." }, 413);
  const body = await c.req.parseBody();
  const docType = String(body.docType ?? "") as KycDocType;
  if (!KYC_DOC_TYPES.includes(docType)) return c.json({ message: "Choose which document this is." }, 400);
  const file = body.file;
  if (!(file instanceof File)) return c.json({ message: "Choose a file to upload." }, 400);
  if (file.size > MAX_BYTES) return c.json({ message: "Files must be under 5 MB." }, 413);

  const input = Buffer.from(await file.arrayBuffer());
  let out: Buffer;
  let ext: "pdf" | "webp";
  if (input.subarray(0, 5).toString("latin1") === "%PDF-") {
    if (docType === "shop_photo" || docType === "owner_photo") return c.json({ message: "Use a photo (JPG or PNG) for this one." }, 415);
    out = input;
    ext = "pdf";
  } else {
    try {
      const img = sharp(input, { limitInputPixels: 50_000_000 });
      const meta = await img.metadata();
      if (!meta.format || !IMAGE_FORMATS.has(meta.format)) throw new Error("format");
      out = await img.rotate().resize(2000, 2000, { fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
      ext = "webp";
    } catch {
      return c.json({ message: "Use a JPG or PNG photo, or a PDF." }, 415);
    }
  }

  // Virus scan before anything is stored (fails closed; lib/virus-scan.ts).
  if (virusScanEnabled()) {
    const scan = await scanBuffer(out);
    if (scan.status === "infected") {
      console.warn("[kyc] upload refused by the virus scan", scan.signature);
      return c.json({ message: "This file can't be accepted. Scan it again from the original document and upload that." }, 422);
    }
    if (scan.status === "unavailable") return c.json({ message: "Couldn't check the file just now. Please try again in a minute." }, 503);
  }

  const key = `${seller.id}/${randomUUID()}.${ext}`;
  try {
    await putObject("kyc", key, out, ext === "pdf" ? "application/pdf" : "image/webp");
  } catch (e) {
    console.error("uploadKycDocument: storage", e);
    return c.json({ message: "Couldn't save the file. Please try again." }, 502);
  }
  const sha256 = createHash("sha256").update(out).digest("hex");
  await db.transaction(async (tx) => {
    await tx.execute(sql`delete from seller_kyc_documents where seller_id = ${seller.id} and doc_type = ${docType} and status <> 'approved'`);
    const d = await tx.execute<{ id: string }>(sql`insert into seller_kyc_documents (seller_id, doc_type, storage_key, sha256) values (${seller.id}, ${docType}, ${key}, ${sha256}) returning id`);
    if (staffRole)
      await audit(
        tx,
        { user: { id: session.user.id }, adminRole: staffRole, ip: requestIp(c), requestId: c.req.header("x-request-id") ?? randomUUID() },
        { action: "kyc.upload", entityType: "seller", entityId: seller.id, after: { docType, documentId: d.rows[0]!.id }, reason: "Uploaded by staff for the seller" },
      );
  });
  return c.json({ ok: true, docType });
}
