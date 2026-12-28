import "server-only";
import { headers } from "next/headers";
import { ts } from "@toumun/i18n/seller";

const baseUrl = process.env.API_URL ?? "http://localhost:4000";

/**
 * Streams a server-made PDF from the API (apps/api/src/modules/seller/documents.ts) with the visitor's
 * session cookie, so the download stays on this site. The API decides who may see it.
 */
export async function proxyPdf(path: string): Promise<Response> {
  const cookie = (await headers()).get("cookie") ?? "";
  const res = await fetch(`${baseUrl}${path}`, {
    headers: cookie ? { cookie } : {},
    cache: "no-store",
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    return new Response(body?.message ?? ts("seller.common.pdfFailed"), {
      status: res.status,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  const out = new Headers({ "cache-control": "private, no-store" });
  for (const h of ["content-type", "content-length", "content-disposition"]) {
    const v = res.headers.get(h);
    if (v) out.set(h, v);
  }
  return new Response(res.body, { status: 200, headers: out });
}
