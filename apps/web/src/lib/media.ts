const MEDIA = process.env.NEXT_PUBLIC_MEDIA_URL ?? "http://localhost:4000/media";

/** Origin of the media service: the layout preconnects to it, since the main photo of most pages comes from there. */
export const MEDIA_ORIGIN = new URL(MEDIA).origin;

/** URL of one rendition of an uploaded image (server- and client-safe; next/image uses image-loader.ts). */
export const mediaSrc = (key: string | null | undefined, size: 200 | 400 | 800 | 1600 = 200): string | null =>
  key ? `${MEDIA}/${key}/${size}.webp` : null;
