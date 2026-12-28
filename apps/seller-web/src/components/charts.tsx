import { ts } from "@toumun/i18n/seller";
import { cn } from "@toumun/ui-web";

/**
 * Small charts drawn in HTML/SVG (no chart library). One series, navy, so no legend;
 * every chart ships a text alternative or a table next to it.
 */

const dayFmt = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const weekdayFmt = new Intl.DateTimeFormat("en-IN", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
/** "2026-12-21" → "21 Dec". The date is already a calendar day in India time. */
export const shortDay = (iso: string) => dayFmt.format(new Date(`${iso}T00:00:00Z`));
export const longDay = (iso: string) => weekdayFmt.format(new Date(`${iso}T00:00:00Z`));

/** Tiny trend line for a KPI tile. Decorative: the tile's number and delta carry the meaning. */
export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  // Fewer than 3 days with activity draws a misleading spike; the number and its delta say enough.
  if (values.filter((v) => v > 0).length < 3) return null;
  const w = 72;
  const h = 24;
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? w / (values.length - 1) : w;
  const pts = values.map((v, i) => [i * step, h - 2 - (v / max) * (h - 4)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const last = pts.at(-1);
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      width={w}
      height={h}
      aria-hidden="true"
      className={cn("shrink-0 overflow-visible text-navy", className)}
    >
      <path d={`${line} L${w} ${h} L0 ${h} Z`} fill="currentColor" opacity="0.08" />
      <path
        d={line}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {last ? <circle cx={last[0]} cy={last[1]} r="2.5" fill="currentColor" /> : null}
    </svg>
  );
}

const nf = new Intl.NumberFormat("en-IN");

/** Rupees without paise, compact for axis labels: ₹1.2k, ₹3.4L. */
export function axisMoney(paise: number): string {
  const r = paise / 100;
  if (r >= 100_000) return `₹${(r / 100_000).toFixed(r >= 1_000_000 ? 0 : 1)}L`;
  if (r >= 1000) return `₹${(r / 1000).toFixed(r >= 10_000 ? 0 : 1)}k`;
  return `₹${nf.format(Math.round(r))}`;
}

/**
 * Daily bars with a hover/focus readout per day. Values are shown on demand, not on every bar.
 * The caller gives a summary sentence for screen readers and, ideally, a table elsewhere.
 */
export function DailyBars({
  days,
  value,
  format,
  detail,
  summary,
  empty = ts("seller.reports.chartEmpty"),
  height = 160,
}: {
  days: { date: string }[];
  value: (i: number) => number;
  format: (v: number) => string;
  detail?: (i: number) => string;
  summary: string;
  empty?: string;
  height?: number;
}) {
  const values = days.map((_, i) => value(i));
  const max = Math.max(...values, 0);
  const top = max === 0 ? 1 : max;
  const every = days.length > 20 ? 7 : days.length > 10 ? 3 : 1;
  return (
    <figure className="m-0">
      <figcaption className="sr-only">{summary}</figcaption>
      <div className="relative" style={{ height }}>
        {/* Gridlines: top value and baseline, recessive. */}
        <div aria-hidden="true" className="absolute inset-0 flex flex-col justify-between">
          <div className="flex items-center gap-2">
            <span className="w-12 shrink-0 text-right text-micro text-ink-3 tabular-nums">
              {max === 0 ? "" : format(max)}
            </span>
            <span className="h-px flex-1 border-t border-dashed border-line" />
          </div>
          <div className="flex items-center gap-2">
            <span className="w-12 shrink-0 text-right text-micro text-ink-3">0</span>
            <span className="h-px flex-1 bg-line" />
          </div>
        </div>
        {max === 0 ? (
          <p className="absolute inset-0 left-14 flex items-center justify-center text-body-sm text-ink-3">
            {empty}
          </p>
        ) : null}
        <ol
          aria-hidden="true"
          className="absolute inset-y-0 right-0 left-14 flex items-end gap-0.5"
        >
          {days.map((d, i) => {
            const v = values[i]!;
            const pct = (v / top) * 100;
            return (
              <li
                key={d.date}
                className="group relative flex h-full flex-1 items-end justify-center"
              >
                <span
                  className={cn(
                    "block w-full max-w-7 rounded-t-xs transition-colors duration-100",
                    v > 0 ? "bg-navy/75 group-hover:bg-navy" : "bg-line",
                  )}
                  style={{ height: v > 0 ? `${Math.max(pct, 2)}%` : "2px" }}
                />
                <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 rounded-xs bg-ink px-2 py-1.5 text-caption whitespace-nowrap text-white shadow-e2 group-hover:block">
                  <span className="block font-semibold tabular-nums">{format(v)}</span>
                  <span className="block text-white/80">
                    {longDay(d.date)}
                    {detail ? `, ${detail(i)}` : ""}
                  </span>
                </span>
              </li>
            );
          })}
        </ol>
      </div>
      {/* Same slots as the bars (equal widths, so each label sits under its own day); a label is wider than its
          slot, so it is positioned over it rather than stretching it. Counted back from today so the last day is
          always labelled and never crowds its neighbour. */}
      <div aria-hidden="true" className="mt-1.5 ml-14 flex h-4 gap-0.5">
        {days.map((d, i) => (
          <span key={d.date} className="relative min-w-0 flex-1">
            {(days.length - 1 - i) % every === 0 ? (
              <span
                className={cn(
                  "absolute top-0 text-micro whitespace-nowrap text-ink-3",
                  i === days.length - 1 ? "right-0" : i === 0 ? "left-0" : "left-1/2 -translate-x-1/2",
                )}
              >
                {shortDay(d.date)}
              </span>
            ) : null}
          </span>
        ))}
      </div>
    </figure>
  );
}

/** A horizontal share bar for table cells (e.g. a product's share of sales). */
export function ShareBar({ pct, className }: { pct: number; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("block h-1.5 w-full rounded-full bg-sunken", className)}>
      <span
        className="block h-full rounded-full bg-navy"
        // A sliver for small shares, nothing at all for zero (a dot would read as "some").
        style={{ width: pct > 0 ? `${Math.max(2, Math.min(100, pct))}%` : 0 }}
      />
    </span>
  );
}
