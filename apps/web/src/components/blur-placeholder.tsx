import { blurhashDataUrl } from "@toumun/utils/blurhash";

/**
 * The photo's BlurHash (made at upload) painted underneath it while it loads: a tiny 8 × 8 image the browser
 * stretches smoothly. Renders nothing for photos without one. Place it before the image in the same
 * positioned frame.
 */
export function BlurPlaceholder({ hash }: { hash: string | null | undefined }) {
  const url = blurhashDataUrl(hash);
  if (!url) return null;
  return (
    <span
      aria-hidden
      className="absolute inset-0 bg-cover bg-center"
      style={{ backgroundImage: `url("${url}")` }}
    />
  );
}
