"use client";

import { useState } from "react";
import { Minus, Plus, Trash } from "@/components/icons";
import { useT } from "@toumun/i18n/react";
import { cn } from "@toumun/ui-web";

/** Quantity stepper: 44px targets, live count announced politely. */
export function Stepper({
  qty,
  max,
  onChange,
  label,
  size = "md",
  className,
}: {
  qty: number;
  max: number;
  onChange: (q: number) => void;
  label: string;
  size?: "sm" | "md";
  className?: string;
}) {
  const t = useT();
  // The number slides up on +, down on −. Tracks the last value seen, so outside changes animate too.
  const [last, setLast] = useState(qty);
  const [dir, setDir] = useState<"up" | "down" | null>(null);
  if (qty !== last) {
    setDir(qty > last ? "up" : "down");
    setLast(qty);
  }
  const h = size === "sm" ? "h-11 lg:h-9" : "h-11";
  const btn = cn(
    "inline-flex w-10 items-center justify-center text-white transition-[background-color,transform] duration-100 hover:bg-navy-pressed active:scale-90 disabled:opacity-40",
    h,
  );
  return (
    <div
      role="group"
      aria-label={t("web.cart.qtyOf", { item: label })}
      className={cn("inline-flex items-center overflow-hidden rounded-sm bg-navy", h, className)}
    >
      <button
        type="button"
        className={btn}
        onClick={() => onChange(qty - 1)}
        aria-label={qty === 1 ? t("web.cart.removeItem", { item: label }) : t("web.cart.decreaseQty")}
      >
        {qty === 1 ? (
          <Trash size={16} weight="bold" aria-hidden />
        ) : (
          <Minus size={16} weight="bold" aria-hidden />
        )}
      </button>
      <output
        aria-live="polite"
        className="min-w-8 overflow-hidden text-center text-body-sm font-semibold text-white tabular-nums"
      >
        <span key={qty} className={cn("inline-block", dir === "up" && "qty-up", dir === "down" && "qty-down")}>
          {qty}
        </span>
      </output>
      <button
        type="button"
        className={btn}
        onClick={() => onChange(qty + 1)}
        disabled={qty >= max}
        aria-label={t("web.cart.increaseQty")}
      >
        <Plus size={16} weight="bold" aria-hidden />
      </button>
    </div>
  );
}
