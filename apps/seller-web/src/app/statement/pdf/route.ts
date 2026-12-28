import type { NextRequest } from "next/server";
import { proxyPdf } from "@/lib/api-pdf";

/** The earnings statement as a server-made PDF: ?from=YYYY-MM-DD&to=YYYY-MM-DD, or ?month=YYYY-MM. */
export async function GET(req: NextRequest) {
  const q = new URLSearchParams();
  for (const k of ["from", "to", "month"]) {
    const v = req.nextUrl.searchParams.get(k);
    if (v) q.set(k, v);
  }
  return proxyPdf(`/pdf/statement${q.size ? `?${q}` : ""}`);
}
