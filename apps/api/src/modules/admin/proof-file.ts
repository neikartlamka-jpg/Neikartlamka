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
 * GET /admin/proof/:id: a rider's proof-of-delivery photo for staff who can see orders (phase2plan.md 4.4). The photo
 * can show a customer's door, so it lives in private storage, every view is written to the audit log, and the browser
 * is told not to cache it. The admin web app proxies it at /proof-photo/<id> with the staff member's cookie.
 */
export async function serveProofPhoto(c: Context): Promise<Response> {
  const me = await staffHttpSession(c, db, "orders.view");
  if (!me.ok) return me.status === 401 ? c.json({ message: me.message }, 401) : c.json({ message: "Not found" }, 404);
  const id = c.req.param("id") ?? "";
  if (!UUID.test(id)) return c.json({ message: "Not found" }, 404);
  const r = await db.execute<{ storage_key: string; owner_id: string }>(sql`
    select storage_key, owner_id from media where id = ${id} and owner_type = 'proof'`);
  const m = r.rows[0];
  if (!m) return c.json({ message: "Not found" }, 404);
  try {
    const file = await getObject("kyc", m.storage_key);
    if (!file) return c.json({ message: "The photo is missing from storage." }, 404);
    await audit(
      db,
      {
        user: { id: me.userId },
        adminRole: me.role,
        ip: requestIp(c),
        requestId: c.req.header("x-request-id") ?? randomUUID(),
      },
      { action: "proof.view", entityType: "seller_order", entityId: m.owner_id },
    );
    return new Response(file.body, {
      headers: {
        "content-type": "image/webp",
        ...(file.size !== null ? { "content-length": String(file.size) } : {}),
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "cross-origin-resource-policy": "same-site",
      },
    });
  } catch (e) {
    console.error("serveProofPhoto: storage", e instanceof Error ? e.message : e);
    return c.json({ message: "The photo is missing from storage." }, 404);
  }
}
