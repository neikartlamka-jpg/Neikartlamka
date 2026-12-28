import { randomUUID } from "node:crypto";
import type { Context } from "hono";
import { sql } from "drizzle-orm";
import { db } from "../../db";
import { requestIp } from "../../lib/client-ip";
import { staffHttpSession } from "../../lib/staff-http";
import { getObject } from "../../lib/storage";
import { audit } from "./audit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Streams one seller paper (PAN, address proof…) to a signed-in admin. KYC files are never public:
 * this is the only route that reads them, it checks the admin role against the database, logs every view
 * in the audit trail, and tells the browser not to cache the file.
 */
export async function serveKycFile(c: Context): Promise<Response> {
  // Same check as requireStaff: live admin session with the second step, from the database (no cookie cache).
  const me = await staffHttpSession(c, db, "sellers.review");
  if (!me.ok)
    return c.json({ message: me.status === 403 ? "Only staff who review sellers can open seller papers." : me.message }, me.status);

  const id = c.req.param("id") ?? "";
  if (!UUID.test(id)) return c.json({ message: "Not found" }, 404);
  const r = await db.execute<{ storage_key: string; seller_id: string; doc_type: string }>(sql`
    select storage_key, seller_id, doc_type from seller_kyc_documents where id = ${id}`);
  const doc = r.rows[0];
  if (!doc) return c.json({ message: "Not found" }, 404);
  try {
    const file = await getObject("kyc", doc.storage_key);
    if (!file) return c.json({ message: "The file is missing from storage." }, 404);
    await audit(
      db,
      {
        user: { id: me.userId },
        adminRole: me.role,
        ip: requestIp(c),
        requestId: c.req.header("x-request-id") ?? randomUUID(),
      },
      { action: "kyc.view", entityType: "seller", entityId: doc.seller_id, reason: doc.doc_type },
    );
    const pdf = doc.storage_key.endsWith(".pdf");
    return new Response(file.body, {
      headers: {
        "content-type": pdf ? "application/pdf" : "image/webp",
        ...(file.size !== null ? { "content-length": String(file.size) } : {}),
        "content-disposition": `inline; filename="${doc.doc_type}.${pdf ? "pdf" : "webp"}"`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "cross-origin-resource-policy": "same-site",
      },
    });
  } catch (e) {
    console.error("serveKycFile: storage", e instanceof Error ? e.message : e);
    return c.json({ message: "The file is missing from storage." }, 404);
  }
}
