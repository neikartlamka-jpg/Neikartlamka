"use client";

import Image from "@/components/img";
import { ViewTransition, useState } from "react";
import { cn } from "@toumun/ui-web";
import { useT } from "@toumun/i18n/react";
import { BlurPlaceholder } from "./blur-placeholder";
import { LoomTile } from "./loom-tile";

/**
 * Main image + thumbnails. Thumbs are real buttons. The first photo shares a view-transition name
 * with the card that was tapped, so it morphs out of the grid into place.
 */
export function Gallery({
  images,
  title,
  productId,
  category,
  shop,
}: {
  images: { key: string; alt: string; blurhash?: string | null }[];
  title: string;
  productId: string;
  category?: string;
  shop?: string;
}) {
  const t = useT();
  const [i, setI] = useState(0);
  const current = images[i];
  const frame = "relative aspect-square overflow-hidden rounded-md bg-loom ring-1 ring-line/70";
  return (
    <div className="flex flex-col gap-3 md:flex-row-reverse">
      <ViewTransition name={`p-${productId}`} share="morph" default="none">
        <div className={cn(frame, "flex-1")}>
          {current ? (
            <>
              <BlurPlaceholder hash={current.blurhash} />
              <Image
                key={current.key}
                src={current.key}
                alt={current.alt}
                fill
                preload
                fetchPriority="high"
                sizes="(min-width: 80rem) 560px, (min-width: 64rem) 50vw, 100vw"
                className="object-cover"
              />
            </>
          ) : (
            <>
              <LoomTile category={category} shop={shop} />
              <span className="sr-only">{t("web.gallery.noPhoto", { title })}</span>
            </>
          )}
        </div>
      </ViewTransition>
      {images.length > 1 ? (
        <div role="group" aria-label={t("web.gallery.photos")} className="flex gap-2 md:flex-col">
          {images.map((img, n) => (
            <button
              key={img.key}
              type="button"
              aria-label={t("web.gallery.photoOf", { n: n + 1, total: images.length })}
              aria-pressed={n === i}
              onClick={() => setI(n)}
              className={cn(
                "relative size-16 overflow-hidden rounded-sm border-2 bg-loom transition-[border-color,transform] duration-150 active:scale-95 md:size-18",
                n === i ? "border-ink" : "border-transparent hover:border-line",
              )}
            >
              <Image src={img.key} alt="" fill sizes="72px" className="object-cover" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
