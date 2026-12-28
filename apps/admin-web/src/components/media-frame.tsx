"use client";

/**
 * Any picture in the panel (shop photos, product photos, KYC documents, banners) in a fixed-ratio frame, so it
 * always fits its box and never pushes the layout or overflows the screen. The frame takes the width it's
 * given (max 100%) and its height from `ratio`; the picture is cropped (`cover`) or letterboxed (`contain`).
 *
 *   <MediaFrame src={p.imageKey} alt={p.title} ratio="1/1" className="w-24" />           // product thumb
 *   <MediaFrame src={banner.imageKey} alt="" ratio="16/5" fit="cover" />                 // banner preview
 *   <MediaFrame src={docUrl} unoptimized alt="PAN card" ratio="4/3" fit="contain" zoomable />   // KYC doc
 *
 * `src` is a media key (served through the media loader) or, with `unoptimized`, a full URL / same-site path
 * (e.g. the KYC proxy). `zoomable` opens the picture full-screen (Esc or click to close). PDFs: pass
 * `kind="pdf"` to show a file tile that opens it in a new tab.
 */
import { ta } from "@toumun/i18n/admin";
import { useRef } from "react";
import Image from "next/image";
import { FilePdf, ImageSquare, MagnifyingGlassPlus, X } from "@phosphor-icons/react";
import { cn } from "@toumun/ui-web";
import { useBackdropClose } from "@/lib/dialog";

export type Ratio = "1/1" | "4/3" | "3/4" | "16/9" | "16/5" | "3/1" | "2/1" | (string & {});

export function MediaFrame({
  src,
  alt,
  ratio = "1/1",
  fit = "cover",
  sizes = "(max-width: 768px) 100vw, 400px",
  zoomable = false,
  unoptimized = false,
  kind = "image",
  className,
  rounded = "rounded-sm",
  preload = false,
}: {
  src: string | null | undefined;
  alt: string;
  ratio?: Ratio;
  fit?: "cover" | "contain";
  sizes?: string;
  zoomable?: boolean;
  unoptimized?: boolean;
  kind?: "image" | "pdf";
  className?: string;
  rounded?: string;
  /** Above-the-fold hero image only. */
  preload?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useBackdropClose(dialog, true);
  const frame = cn(
    "relative block w-full max-w-full min-w-0 overflow-hidden border border-line bg-sunken",
    rounded,
    className,
  );
  const style = { aspectRatio: ratio.replace("/", " / ") };

  if (!src)
    return (
      <span className={cn(frame, "flex items-center justify-center")} style={style}>
        <ImageSquare size={24} aria-hidden className="text-control" />
        <span className="sr-only">{ta("admin.media.noImage")}</span>
      </span>
    );

  if (kind === "pdf")
    return (
      <a
        href={src}
        target="_blank"
        rel="noreferrer"
        className={cn(
          frame,
          "flex flex-col items-center justify-center gap-1.5 p-2 text-center hover:border-control",
        )}
        style={style}
      >
        <FilePdf size={28} aria-hidden className="text-danger" />
        <span className="line-clamp-2 text-caption break-all text-ink-2">{alt}</span>
        <span className="sr-only">
          {ta("admin.media.openFile")} {ta("admin.common.opensInNewTab")}
        </span>
      </a>
    );

  const img = (
    <Image
      src={src}
      alt={zoomable ? "" : alt}
      fill
      sizes={sizes}
      unoptimized={unoptimized}
      preload={preload}
      className={fit === "cover" ? "object-cover" : "object-contain"}
    />
  );

  if (!zoomable)
    return (
      <span className={frame} style={style}>
        {img}
      </span>
    );

  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className={cn(frame, "group cursor-zoom-in")}
        style={style}
        aria-label={ta("admin.media.zoom", { alt })}
      >
        {img}
        <span
          aria-hidden="true"
          className="absolute right-1.5 bottom-1.5 inline-flex size-7 items-center justify-center rounded-sm bg-ink/70 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
        >
          <MagnifyingGlassPlus size={16} />
        </span>
      </button>
      <dialog
        ref={dialog}
        aria-label={ta("admin.media.zoomed", { alt })}
        className="m-auto h-[calc(100dvh-2rem)] max-h-none w-[calc(100vw-2rem)] max-w-none overflow-hidden rounded-md bg-transparent p-0 backdrop:bg-ink/80"
      >
        <span className="relative block h-full w-full cursor-zoom-out">
          {/* Full screen: the original rendition, scaled down to fit, never cropped. */}
          <Image
            src={src}
            alt={alt}
            fill
            sizes="100vw"
            unoptimized={unoptimized}
            className="object-contain"
          />
        </span>
        <button
          type="button"
          onClick={() => dialog.current?.close()}
          className="absolute top-2 right-2 inline-flex size-11 items-center justify-center rounded-full bg-ink/70 text-white hover:bg-ink"
          aria-label={ta("admin.media.close")}
        >
          <X size={20} aria-hidden />
        </button>
      </dialog>
    </>
  );
}
