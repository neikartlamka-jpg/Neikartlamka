import { useId } from "react";
import { cn } from "./cn";

/**
 * The selvedge stripe: a thin woven band of ink, navy and one madder thread,
 * after the edge of a hand-loomed puan. Used in a few places only (design spec §2, "Motif rules").
 * `animate` weaves it in from the left once (the order-placed moment); the app supplies the
 * `selvedge-weave` keyframes and its reduced-motion fallback (shown fully drawn).
 */
export function SelvedgeStripe({
  className,
  height = 6,
  animate = false,
}: {
  className?: string;
  height?: number;
  animate?: boolean;
}) {
  const id = `tb-selvedge-${useId().replace(/:/g, "")}`;
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className={cn("block w-full", animate && "selvedge-weave", className)}
      height={height}
      preserveAspectRatio="none"
    >
      <defs>
        <pattern id={id} width="24" height={height} patternUnits="userSpaceOnUse">
          <rect width="24" height={height} className="fill-ink" />
          <rect y={height / 3} width="24" height={height / 3} className="fill-navy" />
          <path d={`M0 ${height / 2} L6 ${height / 3} L12 ${height / 2} L18 ${height / 3} L24 ${height / 2}`} className="stroke-thread" strokeWidth="1" fill="none" />
          <rect x="11" y={height / 3} width="2" height={height / 3} className="fill-canvas" opacity="0.5" />
        </pattern>
      </defs>
      <rect width="100%" height={height} fill={`url(#${id})`} />
    </svg>
  );
}
