import type { ReactNode } from "react";
import { cn } from "@toumun/ui-web";
import { Thumb } from "@/components/ui";

export type LineFigure = { label: string; value: ReactNode; strong?: boolean };
export type Line = {
  key: string;
  imageKey: string | null;
  title: string;
  sub: string;
  extra?: ReactNode;
  figures: LineFigure[];
  tone?: "warning" | "danger";
};

/**
 * Items on a stock-in, transfer or count, read-only. A product on the left and its figures on the right once the list is 42rem wide;
 * on phones the figures wrap under the product with their labels, so nothing scrolls sideways.
 * Column labels show once above the list when wide (the figures repeat them for screen readers).
 */
export function LineList({
  lines,
  heads,
  caption,
}: {
  lines: Line[];
  heads: string[];
  caption: string;
}) {
  const cols = heads.length;
  const grid = cn(
    "@2xl:grid @2xl:items-center @2xl:gap-4",
    cols === 1 && "@2xl:grid-cols-[minmax(0,1fr)_8rem]",
    cols === 2 && "@2xl:grid-cols-[minmax(0,1fr)_repeat(2,7.5rem)]",
    cols === 3 && "@2xl:grid-cols-[minmax(0,1fr)_repeat(3,7.5rem)]",
    cols >= 4 && "@2xl:grid-cols-[minmax(0,1fr)_repeat(4,7rem)]",
  );
  return (
    <div className="@container">
      <div
        aria-hidden
        className={cn(
          "hidden border-b border-line px-4 py-2 text-caption font-medium text-ink-3",
          grid,
        )}
      >
        <span />
        {heads.map((h) => (
          <span key={h} className="text-right">
            {h}
          </span>
        ))}
      </div>
      <ul aria-label={caption} className="divide-y divide-line">
        {lines.map((l) => (
          <li
            key={l.key}
            className={cn(
              "px-4 py-3",
              grid,
              l.tone === "warning" && "bg-warning-subtle/50",
              l.tone === "danger" && "bg-danger-subtle/50",
            )}
          >
            <div className="flex min-w-0 items-center gap-3">
              <Thumb imageKey={l.imageKey} />
              <div className="min-w-0">
                <p className="line-clamp-2 font-medium text-ink">{l.title}</p>
                <p className="truncate text-caption text-ink-3">{l.sub}</p>
                {l.extra}
              </div>
            </div>
            <dl className="@2xl:contents mt-2 flex flex-wrap gap-x-5 gap-y-1 pl-[52px]">
              {l.figures.map((f) => (
                <div
                  key={f.label}
                  className="@2xl:block @2xl:text-right flex items-baseline gap-1.5"
                >
                  <dt className="@2xl:sr-only text-caption text-ink-3">{f.label}</dt>
                  <dd
                    className={cn(
                      "num text-body-sm",
                      f.strong ? "font-semibold text-ink" : "text-ink-2",
                    )}
                  >
                    {f.value}
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}
