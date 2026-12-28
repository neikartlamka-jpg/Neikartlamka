"use client";

import { getImageProps, type ImageProps } from "next/image";
import { useCallback, useRef, type SyntheticEvent } from "react";
import { preload } from "react-dom";
import { renditionFor } from "@toumun/i18n";
import { useDataSaver } from "@toumun/i18n/react";

const MEDIA = process.env.NEXT_PUBLIC_MEDIA_URL ?? "http://localhost:4000/media";
const SIZES = [200, 400, 800, 1600] as const;

/** Data saver: one rendition smaller, never above 400 px (packages/i18n data-saver.ts). */
function saverLoader({ src, width }: { src: string; width: number }): string {
  return `${MEDIA}/${src}/${renditionFor(width, true)}.webp`;
}

/** Same widths as lib/image-loader.ts, AVIF instead of WebP (the media service writes both for every photo). */
function avifLoader({ src, width }: { src: string; width: number }): string {
  return `${MEDIA}/${src}/${SIZES.find((s) => s >= width) ?? 1600}.avif`;
}

/**
 * next/image for media-service photos. Use this instead of next/image (the logo, which is unoptimized,
 * is the one exception).
 *
 * - Normally renders `<picture>`: AVIF for browsers that show it (about 45% lighter), WebP for the rest
 *   (iOS before 16.4). The wrapper is `display: contents`, so layouts see the `<img>` exactly as before.
 * - With data saver on it asks for smaller WebP renditions and never preloads.
 * - Built on `getImageProps` and a plain `<img>`, so pages don't also ship the next/image component.
 */
export default function Image(props: ImageProps) {
  const saver = useDataSaver();
  if (props.unoptimized) return <Img {...props} />;
  if (saver) {
    return (
      <Img
        {...props}
        loader={saverLoader}
        preload={false}
        priority={false}
        fetchPriority={undefined}
        loading="lazy"
      />
    );
  }
  return <Img {...props} avif />;
}

function Img({
  preload: wantPreload,
  priority,
  onLoad,
  onError,
  avif: withAvif = false,
  ...props
}: ImageProps & { avif?: boolean }) {
  const eager = Boolean(wantPreload || priority);
  const { props: img } = getImageProps({ ...props, ...(eager ? { loading: "eager" as const } : {}) });
  const avif = withAvif ? getImageProps({ ...props, loader: avifLoader }).props : null;

  // Above-the-fold photos: tell the browser about the AVIF before it parses the <img>. Browsers that can't
  // show AVIF ignore a typed preload, so nothing is fetched twice.
  if (eager && avif?.srcSet) {
    preload(avif.src, {
      as: "image",
      type: "image/avif",
      imageSrcSet: avif.srcSet,
      imageSizes: avif.sizes,
      fetchPriority: "high",
    });
  }

  // A photo can finish before React attaches onLoad (cached, or loaded during hydration). next/image covers
  // that case itself; a plain <img> doesn't, and FadeImage would then stay invisible.
  const settled = useRef<string | null>(null);
  const settle = useCallback(
    (node: HTMLImageElement | null) => {
      if (!node?.complete || settled.current === node.currentSrc) return;
      settled.current = node.currentSrc;
      const event = { currentTarget: node, target: node } as unknown as SyntheticEvent<HTMLImageElement>;
      if (node.naturalWidth > 0) onLoad?.(event);
      else onError?.(event);
    },
    [onLoad, onError],
  );

  // alt comes from the caller through getImageProps.
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  const photo = <img {...img} ref={settle} onLoad={onLoad} onError={onError} />;
  if (!avif) return photo;
  return (
    <picture className="contents">
      {avif.srcSet ? <source type="image/avif" srcSet={avif.srcSet} sizes={avif.sizes} /> : null}
      {photo}
    </picture>
  );
}

export type { ImageProps };
