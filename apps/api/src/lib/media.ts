/**
 * Serves product photos at `/media/<key>/<width>.<format>`. With STORAGE_DRIVER=local they come from MEDIA_DIR;
 * with s3 the browser is sent to the CDN (MEDIA_PUBLIC_URL), or, when that CDN points back here, the photo is
 * read from the bucket. The URL shape is the same everywhere, so NEXT_PUBLIC_MEDIA_URL can point at either.
 */
import type { Context } from "hono";
import { getObject, publicMediaUrl } from "./storage";

const TYPES: Record<string, string> = { webp: "image/webp", avif: "image/avif", jpg: "image/jpeg" };

export async function serveMedia(c: Context): Promise<Response> {
  const key = c.req.path.replace(/^\/media\//, "");
  if (!/^[a-z0-9/_-]+\/(200|400|800|1600)\.(webp|avif|jpg)$/.test(key) || key.includes("..")) return c.notFound();
  const cdn = publicMediaUrl(key);
  if (cdn) return c.redirect(cdn, 301);
  try {
    const obj = await getObject("media", key);
    if (!obj) return c.notFound();
    const ext = key.split(".").pop() ?? "webp";
    return new Response(obj.body, {
      headers: {
        "content-type": TYPES[ext] ?? "application/octet-stream",
        ...(obj.size !== null ? { "content-length": String(obj.size) } : {}),
        "cache-control": "public, max-age=31536000, immutable",
        "cross-origin-resource-policy": "cross-origin",
      },
    });
  } catch (e) {
    console.error("serveMedia", key, e);
    return c.notFound();
  }
}
