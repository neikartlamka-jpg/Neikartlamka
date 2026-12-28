import "server-only";
import { headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";

/**
 * Passes the shopper's address to the API, so its rate limits count each visitor rather than this server.
 * With INTERNAL_API_TOKEN set (production), the API trusts `x-visitor-ip`; without it, `x-forwarded-for`.
 */
export async function visitorHeaders(): Promise<Record<string, string>> {
  try {
    const h = await headers();
    const ip =
      h.get("cf-connecting-ip") ??
      h.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      h.get("x-real-ip");
    if (!ip) return {};
    const out: Record<string, string> = { "x-forwarded-for": ip };
    const token = process.env.INTERNAL_API_TOKEN;
    if (token) {
      out["x-internal-token"] = token;
      out["x-visitor-ip"] = ip;
    }
    return out;
  } catch (e) {
    // Outside a request (build time) there is no visitor; let Next's own signals through.
    unstable_rethrow(e);
    return {};
  }
}
