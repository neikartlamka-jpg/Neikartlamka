import type { NextRequest } from "next/server";
import { proxyPdf } from "@/lib/api-pdf";
import { daysParam } from "@/lib/report-export";

/** The reports page as a server-made PDF (API /pdf/report). ?days=7|30|90 */
export async function GET(req: NextRequest) {
  return proxyPdf(`/pdf/report?days=${daysParam(req.nextUrl.searchParams.get("days"))}`);
}
