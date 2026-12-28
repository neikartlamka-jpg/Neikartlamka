import { discountPercent, formatINR, spokenPrice } from "@toumun/utils/money";
import { cn } from "./cn";

/**
 * Fixed price layout: price (ink, 600) · MRP struck through · discount badge.
 * Never coloured text. Read aloud as "₹340, was ₹400".
 */
export function Price({
  price,
  mrp,
  size = "md",
  offText = (pct) => `${pct}% off`,
  className,
}: {
  price: number;
  mrp?: number;
  size?: "sm" | "md" | "lg";
  /** The discount badge in the page's language; English by default. */
  offText?: (pct: number) => string;
  className?: string;
}) {
  const off = mrp ? discountPercent(mrp, price) : 0;
  return (
    <p className={cn("flex flex-wrap items-baseline gap-x-2 gap-y-1", className)}>
      <span className="sr-only">{spokenPrice(price, off > 0 ? mrp : undefined)}</span>
      <span
        aria-hidden="true"
        className={cn(
          "font-semibold text-ink tabular-nums",
          size === "sm" && "text-body-sm",
          size === "md" && "text-body",
          size === "lg" && "text-h1",
        )}
      >
        {formatINR(price)}
      </span>
      {off > 0 && mrp ? (
        <>
          <s aria-hidden="true" className={cn("text-ink-3 tabular-nums", size === "lg" ? "text-body" : "text-caption")}>
            {formatINR(mrp)}
          </s>
          <span aria-hidden="true" className="rounded-xs bg-navy-subtle px-1.5 text-caption font-medium text-navy">
            {offText(off)}
          </span>
        </>
      ) : null}
    </p>
  );
}
