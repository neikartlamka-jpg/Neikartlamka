"use client";

/**
 * A copy of the customer site's home banner slide (apps/web/src/components/banner-set.tsx `Slide`), drawn at a
 * fixed device width for the phone and desktop previews: on phones the photo sits on top (2 : 1), on a
 * computer it fills the right three-fifths of a 4 : 1 strip. Sponsored banners carry the "Sponsored" badge.
 * Keep it in step with the customer slide.
 */
import { ta } from "@toumun/i18n/admin";
import { CaretRight, ImageSquare } from "@phosphor-icons/react";
import { cn } from "@toumun/ui-web";
import { MediaFrame } from "@/components/media-frame";

export interface SlideData {
  title: string;
  subtitle: string | null;
  /** A full URL (media rendition or a local preview of the chosen file), or null for a text banner. */
  src: string | null;
  alt: string;
  sponsored: boolean;
}

export function BannerSlide({
  device,
  banner: b,
}: {
  device: "phone" | "desktop";
  banner: SlideData;
}) {
  const desktop = device === "desktop";
  const title = b.title.trim() || ta("admin.banners.previewTitleEmpty");
  const text = (
    <span className={cn("flex min-w-0 flex-col justify-center gap-1.5", desktop ? "p-8" : "p-4")}>
      {b.sponsored ? (
        <span className="inline-flex w-fit items-center rounded-full bg-surface px-2 py-0.5 text-caption font-medium text-ink-2 ring-1 ring-line">
          {ta("admin.banners.previewSponsored")}
        </span>
      ) : null}
      <span
        className={cn(
          "line-clamp-2 font-semibold text-balance text-ink",
          desktop ? "text-h2" : "text-h3",
          !b.title.trim() && "text-ink-3",
        )}
      >
        {title}
      </span>
      {b.subtitle?.trim() ? (
        <span
          className={cn(
            "line-clamp-2 max-w-[48ch] text-ink-2",
            desktop ? "text-body" : "text-body-sm",
          )}
        >
          {b.subtitle}
        </span>
      ) : null}
      <span className="mt-1 inline-flex items-center gap-1 text-body-sm font-semibold text-navy">
        {ta("admin.banners.previewSeeMore")}
        <CaretRight size={14} weight="bold" aria-hidden />
      </span>
    </span>
  );

  return (
    // A mock of the page around it: the site's side padding at that width.
    <div className={cn("bg-canvas", desktop ? "px-8 py-6" : "px-4 py-4")}>
      <div
        className={cn(
          "relative grid w-full overflow-hidden rounded-md after:pointer-events-none after:absolute after:inset-0 after:rounded-md after:ring-1 after:ring-line/70 after:ring-inset",
          b.src
            ? desktop
              ? "aspect-[4/1] grid-cols-[minmax(0,2fr)_minmax(0,3fr)] bg-surface"
              : "grid-rows-[auto_1fr] bg-surface"
            : "min-h-36 bg-navy-subtle",
        )}
      >
        {b.src ? (
          <>
            <span
              className={cn(
                "relative block w-full overflow-hidden bg-sunken",
                desktop ? "order-2 h-full" : "aspect-[2/1]",
              )}
            >
              {/* Plain img: the source may be a local preview of a file not uploaded yet. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={b.src} alt={b.alt} className="absolute inset-0 size-full object-cover" />
            </span>
            {text}
          </>
        ) : (
          text
        )}
      </div>
    </div>
  );
}

/** The 3 : 1 frame used for banners in lists, with a text-banner look when there is no photo. */
export function BannerThumb({
  imageKey,
  alt,
  title,
  className,
}: {
  imageKey: string | null;
  alt: string;
  title: string;
  className?: string;
}) {
  if (imageKey)
    return (
      <MediaFrame
        src={imageKey}
        alt={alt}
        ratio="3/1"
        sizes="(max-width: 768px) 100vw, 320px"
        className={className}
      />
    );
  return (
    <span
      className={cn(
        "relative block w-full min-w-0 overflow-hidden rounded-sm border border-line bg-navy-subtle",
        className,
      )}
      style={{ aspectRatio: "3 / 1" }}
    >
      <span className="absolute inset-0 flex items-center gap-2 px-3">
        <ImageSquare size={18} aria-hidden className="shrink-0 text-navy/60" />
        <span className="line-clamp-2 text-caption font-semibold text-navy">{title}</span>
        <span className="sr-only">{ta("admin.banners.textBanner")}</span>
      </span>
    </span>
  );
}
