/**
 * Paid placements (phase2plan.md 4.9): a click goes through the API's counter, which redirects back to a path on
 * this site, and a lazy 1×1 image counts a view when the placement comes near the screen. No cookies, no script.
 */
const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

/** The link for a placement: through the click counter when it is a paid one and the target is on this site. */
export function adHref(adId: string | null | undefined, path: string): string {
  if (!adId || !path.startsWith("/") || path.startsWith("//")) return path;
  return `${API}/ads/${encodeURIComponent(adId)}/c?to=${encodeURIComponent(path)}`;
}

/** Search engines must not follow or credit paid links. */
export const adRel = (adId: string | null | undefined) => (adId ? "sponsored nofollow" : undefined);

export const adPixelSrc = (adId: string) => `${API}/ads/${encodeURIComponent(adId)}/v.gif`;
