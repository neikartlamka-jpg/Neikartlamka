import { ta } from "@toumun/i18n/admin";
import type { NextRequest } from "next/server";

const API = process.env.API_URL ?? "http://localhost:4000";

/**
 * Same-origin window onto a seller's KYC paper. The API decides (admin role, checked in the database)
 * and logs the view; this only forwards the staff member's cookie and passes the file through, uncached.
 */
export async function GET(req: NextRequest, ctx: RouteContext<"/kyc/[id]">) {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id))
    return new Response(ta("admin.files.notFound"), { status: 404 });
  const res = await fetch(`${API}/admin/kyc/${id}`, {
    headers: {
      cookie: req.headers.get("cookie") ?? "",
      "x-forwarded-for": req.headers.get("x-forwarded-for") ?? "",
    },
    cache: "no-store",
  });
  if (!res.ok || !res.body) {
    const msg =
      res.status === 403
        ? ta("admin.files.adminsOnly")
        : res.status === 401
          ? ta("admin.files.signInAgain")
          : ta("admin.files.fileUnavailable");
    return new Response(msg, {
      status: res.status === 200 ? 502 : res.status,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
  return new Response(res.body, {
    headers: {
      "content-type": res.headers.get("content-type") ?? "application/octet-stream",
      "content-disposition": res.headers.get("content-disposition") ?? "inline",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "x-frame-options": "SAMEORIGIN",
      "referrer-policy": "no-referrer",
    },
  });
}
