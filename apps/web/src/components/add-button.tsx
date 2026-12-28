"use client";

import Link from "@/components/link";
import { useState } from "react";
import { cn } from "@toumun/ui-web";
import type { ProductCard } from "@toumun/contracts";
import { useT } from "@toumun/i18n/react";
import { useCart } from "./cart";
import { Stepper } from "./stepper";

/** Card-level add. Products with options open the product page instead of guessing a size. */
const BASE =
  "inline-flex h-11 items-center justify-center gap-1.5 rounded-sm text-body-sm font-semibold transition-[background-color,color,transform] duration-100 lg:h-9";
const OUTLINE = cn(
  BASE,
  "border border-navy/70 bg-surface px-4 text-navy hover:border-navy hover:bg-navy-subtle active:scale-[0.97]",
);

export function AddButton({ p, full = false }: { p: ProductCard; full?: boolean }) {
  const t = useT();
  const cart = useCart();
  const qty = cart.qtyOf(p.defaultVariantId);
  // Only animate the Add ⇄ stepper swap the shopper caused, never on page load.
  const [touched, setTouched] = useState(false);
  const swap = touched ? "swap-in" : undefined;

  if (!p.inStock) {
    return (
      <span className={cn(BASE, "bg-sunken px-4 font-medium text-ink-3", full && "w-full")}>
        {t("web.product.outOfStock")}
      </span>
    );
  }
  if (p.variantCount > 1) {
    return (
      <Link
        href={`/p/${p.slug}`}
        className={cn(OUTLINE, full && "w-full")}
        aria-label={t("web.buyBox.optionsFor", { count: p.variantCount, title: p.title })}
      >
        {t("web.buyBox.options", { count: p.variantCount })}
      </Link>
    );
  }
  if (qty > 0) {
    return (
      <>
        <Stepper
          size="sm"
          qty={qty}
          max={10}
          label={p.title}
          onChange={(q) => {
            setTouched(true);
            cart.setQty(p.defaultVariantId, q);
          }}
          className={cn("h-11 lg:h-9", full && "flex w-full justify-between", swap)}
        />
        {touched ? (
          <span role="status" className="sr-only">
            {t("web.buyBox.addedToCart")}
          </span>
        ) : null}
      </>
    );
  }
  return (
    <button
      type="button"
      className={cn(OUTLINE, "min-w-20", full && "w-full", swap)}
      aria-label={t("web.buyBox.addTitleToCart", { title: p.title })}
      onClick={() => {
        setTouched(true);
        cart.add({
          variantId: p.defaultVariantId,
          productSlug: p.slug,
          title: p.title,
          variantLabel: null,
          imageKey: p.image?.key ?? null,
          pricePaise: p.pricePaise,
          mrpPaise: p.mrpPaise,
          storeName: p.store.name,
          storeSlug: p.store.slug,
          maxQty: 10,
        });
      }}
    >
      {t("web.buyBox.add")}
    </button>
  );
}
