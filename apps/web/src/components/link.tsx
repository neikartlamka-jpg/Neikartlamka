"use client";

import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useRef, type ComponentProps } from "react";
import { useDataSaver } from "@toumun/i18n/react";

/**
 * next/link with two extras. Use this instead of next/link.
 * - Data saver on: no prefetching at all.
 * - Otherwise, the whole page is fetched the moment a finger touches the link (or a mouse hovers it), so by the
 *   time the tap ends the page is usually ready and opens instantly. Viewport prefetching stays as Next does it.
 */
export default function Link({
  prefetch,
  onMouseEnter,
  onTouchStart,
  onPointerDown,
  ...props
}: ComponentProps<typeof NextLink>) {
  const saver = useDataSaver();
  const router = useRouter();
  const done = useRef(false);
  const href = typeof props.href === "string" ? props.href : null;

  const warm = () => {
    if (
      saver ||
      done.current ||
      prefetch === false ||
      !href?.startsWith("/") ||
      href.startsWith("//")
    )
      return;
    done.current = true;
    router.prefetch(href, { kind: "full" });
  };

  return (
    <NextLink
      {...props}
      prefetch={saver ? false : prefetch}
      onMouseEnter={(e) => {
        warm();
        onMouseEnter?.(e);
      }}
      onTouchStart={(e) => {
        warm();
        onTouchStart?.(e);
      }}
      onPointerDown={(e) => {
        warm();
        onPointerDown?.(e);
      }}
    />
  );
}
