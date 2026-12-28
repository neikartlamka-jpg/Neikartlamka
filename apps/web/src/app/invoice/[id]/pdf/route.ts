import { proxyPdf } from "@/lib/api-pdf";

/** The tax invoice as a server-made PDF. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return proxyPdf(`/pdf/invoice/${encodeURIComponent(id)}`);
}
