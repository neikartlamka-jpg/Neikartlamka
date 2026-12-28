import { ta } from "@toumun/i18n/admin";
import type { NextRequest } from "next/server";

const API = process.env.API_URL ?? "http://localhost:4000";

/**
 * Same-origin window onto a rider's proof-of-delivery photo. The API decides who may see it (admin role, checked in the
 * database); this only forwards the staff member's cookie and passes the photo through, uncached.
 */
export async function GET(req: NextRequest, ctx: RouteContext<"/proof-photo/[id]">) {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id))
    return new Response(ta("admin.files.notFound"), { status: 404 });
  const res = await fetch(`${API}/admin/proof/${id}`, {
    headers: {
      cookie: req.headers.get("cookie") ?? "",
      "x-forwarded-for": req.headers.get("x-forwarded-for") ?? "",
    },
    cache: "no-store",
  });
  if (!res.ok || !res.body) {
    const msg =
      res.status === 401 ? ta("admin.files.signInAgain") : ta("admin.files.photoUnavailable");
    return new Response(msg, {
      status: res.status === 200 ? 502 : res.status,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
  return new Response(res.body, {
    headers: {
      "content-type": res.headers.get("content-type") ?? "image/webp",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "x-frame-options": "SAMEORIGIN",
      "referrer-policy": "no-referrer",
    },
  });
}
