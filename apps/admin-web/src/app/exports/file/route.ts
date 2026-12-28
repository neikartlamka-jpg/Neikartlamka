import { ta } from "@toumun/i18n/admin";
import type { NextRequest } from "next/server";

const API = process.env.API_URL ?? "http://localhost:4000";
/** Only the API's signed export links: /admin/exports/<uuid>/file?exp=…&sig=… */
const LINK = /^\/admin\/exports\/[0-9a-f-]{36}\/file\?exp=\d{1,13}&sig=[A-Za-z0-9_-]{16,128}$/i;

/**
 * Same-origin download of a finished export (DataTable → Export). The API checks the signature, its expiry, the
 * staff member's session and that the file is theirs; this forwards their cookie and streams the file, uncached.
 */
export async function GET(req: NextRequest) {
  const u = req.nextUrl.searchParams.get("u") ?? "";
  if (!LINK.test(u)) return new Response(ta("admin.files.notFound"), { status: 404 });
  const res = await fetch(`${API}${u}`, {
    headers: {
      cookie: req.headers.get("cookie") ?? "",
      "x-forwarded-for": req.headers.get("x-forwarded-for") ?? "",
    },
    cache: "no-store",
  });
  if (!res.ok || !res.body) {
    const msg =
      res.status === 401
        ? ta("admin.files.signInAgain")
        : res.status === 403
          ? ta("admin.files.adminsOnly")
          : ta("admin.files.fileUnavailable");
    return new Response(msg, {
      status: res.status === 200 ? 502 : res.status,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
  return new Response(res.body, {
    headers: {
      "content-type": res.headers.get("content-type") ?? "application/octet-stream",
      "content-disposition": res.headers.get("content-disposition") ?? "attachment",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
}
