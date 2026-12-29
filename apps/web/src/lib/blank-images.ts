import "server-only";

/**
 * Some sellers upload a flat colour block as a "photo" (a placeholder from their phone's editor).
 * A flat 200 px WebP is a few hundred bytes; any real photo is several KB. We drop those images from
 * API responses so the card shows the loom fallback tile instead of an empty navy or grey block.
 * Renditions are immutable, so each key is checked once per server process.
 *
 * The check goes to the API inside the server (API_URL), never the public media URL: a round trip out through
 * Cloudflare is slow, and the server's firewall may not let containers out at all, which made every page wait for
 * the timeout. A failed check is remembered for a few minutes, so a broken check can't slow every request.
 */
const MEDIA = process.env.API_URL
  ? `${process.env.API_URL.replace(/\/$/, "")}/media`
  : (process.env.NEXT_PUBLIC_MEDIA_URL ?? "http://localhost:4000/media");
const FLAT_BYTES = 1200;
const RETRY_AFTER_MS = 5 * 60_000;
const verdict = new Map<string, Promise<boolean>>();

function isBlank(key: string): Promise<boolean> {
  let v = verdict.get(key);
  if (!v) {
    v = fetch(`${MEDIA}/${key}/200.webp`, { method: "HEAD", signal: AbortSignal.timeout(800) })
      .then((r) => {
        const n = Number(r.headers.get("content-length") ?? NaN);
        return r.ok && Number.isFinite(n) && n < FLAT_BYTES;
      })
      .catch(() => {
        // Never hide a photo because the check failed; try again after a pause, not on every request.
        setTimeout(() => verdict.delete(key), RETRY_AFTER_MS).unref?.();
        return false;
      });
    verdict.set(key, v);
  }
  return v;
}

const SINGLE = new Set(["image", "coverImage", "logoImage"]);
const LISTS = new Set(["images", "previews"]);
type Img = { key: string; alt?: string };
const isImg = (x: unknown): x is Img =>
  typeof x === "object" && x !== null && typeof (x as Img).key === "string";

/** Walks a decoded RPC body and removes flat-colour images in place. */
export async function dropBlankImages(body: unknown): Promise<void> {
  const keys = new Set<string>();
  const visit = (node: unknown, fn: (o: Record<string, unknown>, k: string) => void) => {
    if (Array.isArray(node)) node.forEach((n) => visit(n, fn));
    else if (node && typeof node === "object") {
      for (const k of Object.keys(node)) {
        fn(node as Record<string, unknown>, k);
        visit((node as Record<string, unknown>)[k], fn);
      }
    }
  };
  visit(body, (o, k) => {
    const v = o[k];
    if (SINGLE.has(k) && isImg(v)) keys.add(v.key);
    if (LISTS.has(k) && Array.isArray(v)) v.forEach((i) => isImg(i) && keys.add(i.key));
  });
  if (keys.size === 0) return;
  const blank = new Set<string>();
  await Promise.all([...keys].map(async (k) => (await isBlank(k)) && blank.add(k)));
  if (blank.size === 0) return;
  visit(body, (o, k) => {
    const v = o[k];
    if (SINGLE.has(k) && isImg(v) && blank.has(v.key)) o[k] = null;
    if (LISTS.has(k) && Array.isArray(v)) o[k] = v.filter((i) => !(isImg(i) && blank.has(i.key)));
  });
}

/** fetch() for the server API client: catalogue reads come back without flat-colour images. */
export const fetchWithoutBlankImages: typeof fetch = async (input, init) => {
  const res = await fetch(input, init);
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!res.ok || !/\/rpc\/(catalog|discovery)\//.test(url)) return res;
  if (!(res.headers.get("content-type") ?? "").includes("json")) return res;
  try {
    const body: unknown = await res.clone().json();
    await dropBlankImages(body);
    const headers = new Headers(res.headers);
    headers.delete("content-length");
    headers.delete("content-encoding");
    return new Response(JSON.stringify(body), {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  } catch {
    return res;
  }
};
