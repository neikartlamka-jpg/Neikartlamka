"use client";

import Image, { type ImageProps } from "@/components/img";
import { useState } from "react";
import { cn } from "@toumun/ui-web";

/**
 * next/image that fades in once decoded and steps aside if it fails, so the loom tile underneath
 * shows instead of a broken icon. Opacity only (motion spec §6, "Image load").
 */
export function FadeImage({
  className,
  onLoad,
  onError,
  fade = true,
  ...props
}: ImageProps & {
  /** Off for above-the-fold photos: a fade waits for scripts, which delays the largest paint. */
  fade?: boolean;
}) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  if (state === "failed") return null;
  return (
    <Image
      {...props}
      data-loaded={state === "loaded" ? "" : undefined}
      onLoad={(e) => {
        setState("loaded");
        onLoad?.(e);
      }}
      onError={(e) => {
        setState("failed");
        onError?.(e);
      }}
      className={cn(fade && "img-fade", className)}
    />
  );
}
