import { cn } from "./cn";

/** Compact rating: ★ 4.6 (38). The star is the only decoration; the numbers carry meaning. */
export function Rating({ value, count, className }: { value: number; count: number; className?: string }) {
  if (count === 0) return <span className={cn("text-caption text-ink-3", className)}>No ratings yet</span>;
  return (
    <span className={cn("inline-flex items-center gap-1 text-caption text-ink-2", className)}>
      <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 fill-ink">
        <path d="M8 1.2l2.06 4.18 4.6.67-3.33 3.25.79 4.58L8 11.72l-4.12 2.16.79-4.58L1.34 6.05l4.6-.67L8 1.2z" />
      </svg>
      <span className="font-medium text-ink tabular-nums">{value.toFixed(1)}</span>
      <span className="tabular-nums">({count})</span>
      <span className="sr-only">{`Rated ${value.toFixed(1)} out of 5 from ${count} ratings`}</span>
    </span>
  );
}

/** Five static stars for a single review. */
export function Stars({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn("inline-flex gap-0.5", className)} role="img" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <svg key={i} aria-hidden="true" viewBox="0 0 16 16" className={cn("size-3.5", i <= value ? "fill-ink" : "fill-line")}>
          <path d="M8 1.2l2.06 4.18 4.6.67-3.33 3.25.79 4.58L8 11.72l-4.12 2.16.79-4.58L1.34 6.05l4.6-.67L8 1.2z" />
        </svg>
      ))}
    </span>
  );
}
