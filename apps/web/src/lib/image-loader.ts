"use client";

const SIZES = [200, 400, 800, 1600] as const;
const MEDIA = process.env.NEXT_PUBLIC_MEDIA_URL ?? "http://localhost:4000/media";

/** Maps a requested width to the nearest rendition our media service produces. */
export default function imageLoader({ src, width }: { src: string; width: number }): string {
  const size = SIZES.find((s) => s >= width) ?? 1600;
  return `${MEDIA}/${src}/${size}.webp`;
}
