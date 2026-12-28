import { randomUUID } from "node:crypto";
import type { Context } from "hono";
import { can } from "@toumun/auth";
import { db } from "../../db";
import { requestIp } from "../../lib/client-ip";
import { staffHttpSession } from "../../lib/staff-http";
import { exportKind, exportMime, loadExport, verifyExportLink } from "../../lib/exports";
import { getObject } from "../../lib/storage";
import { audit } from "./audit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Streams a finished export (GET /admin/exports/:id/file?exp=…&sig=…). Needs all of: the staff member's session,
 * a link signed for that same person (admin.exports.download) that is less than 15 minutes old, and the kind's
 * permission still. Files are private; every download is in the audit log; the browser is told not to cache it.
 */
export async function serveExportFile(c: Context): Promise<Response> {
  // Any staff session that passes requireStaff's checks; the kind's own permission is checked below.
  const me = await staffHttpSession(c, db);
  if (!me.ok) return c.json({ message: me.status === 403 ? "Only NEIKart staff can download this." : me.message }, me.status);

  const id = c.req.param("id") ?? "";
  if (!UUID.test(id)) return c.json({ message: "Not found" }, 404);
  const check = verifyExportLink(id, me.userId, c.req.query("exp"), c.req.query("sig"));
  if (check === "bad") return c.json({ message: "Not found" }, 404);
  if (check === "expired") return c.json({ message: "This download link has expired. Press Download again." }, 410);
  const row = await loadExport(db, id);
  if (!row || row.requested_by !== me.userId || row.status !== "ready" || !row.storage_key)
    return c.json({ message: "Not found" }, 404);
  const def = exportKind(row.kind);
  if (!def || !can(me.role, def.permission)) return c.json({ message: "Your role can't download this any more." }, 403);

  const file = await getObject("kyc", row.storage_key).catch((e) => {
    console.error("serveExportFile: storage", e instanceof Error ? e.message : e);
    return null;
  });
  if (!file) return c.json({ message: "The file is missing. Make it again." }, 404);
  await audit(
    db,
    {
      user: { id: me.userId },
      adminRole: me.role,
      ip: requestIp(c),
      requestId: c.req.header("x-request-id") ?? randomUUID(),
    },
    { action: "export.download", entityType: "export", entityId: id, after: { kind: row.kind, format: row.format } },
  );
  const name = (row.file_name ?? `export.${row.format}`).replace(/[^A-Za-z0-9._-]/g, "_");
  return new Response(file.body, {
    headers: {
      "content-type": exportMime(row.format),
      ...(file.size !== null ? { "content-length": String(file.size) } : {}),
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "same-site",
    },
  });
}
