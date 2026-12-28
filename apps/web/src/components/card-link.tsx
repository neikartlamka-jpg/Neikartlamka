"use client";

import Link from "@/components/link";
import type { ComponentProps } from "react";

/**
 * The card's stretched link. On click it names this card's photo `p-<id>` so the product page's
 * gallery can morph out of it; only the clicked card ever carries the name (names must be unique).
 */
export function CardLink({ productId, ...props }: ComponentProps<typeof Link> & { productId: string }) {
  return (
    <Link
      {...props}
      transitionTypes={["nav-forward"]}
      onClick={(e) => {
        props.onClick?.(e);
        const img = e.currentTarget.closest("article")?.querySelector<HTMLElement>("[data-vt-photo]");
        if (img) img.style.viewTransitionName = `p-${productId}`;
      }}
    />
  );
}
