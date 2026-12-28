"use client";

import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "@toumun/ui-web";
import { money, moneyShort } from "@/lib/format";

type Kind = "money" | "integer" | "percent";
type Point = { date: string; value: number };

const PAD = { top: 22, right: 14, bottom: 26, left: 56 };
const DAY = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const WEEKDAY = new Intl.DateTimeFormat("en-IN", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const at = (d: string) => new Date(`${d}T00:00:00Z`);

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

const short = (k: Kind, v: number) =>
  k === "money"
    ? moneyShort(v)
    : k === "percent"
      ? `${Math.round(v * 100)}%`
      : Math.round(v).toLocaleString("en-IN");
const full = (k: Kind, v: number) =>
  k === "money"
    ? money(v)
    : k === "percent"
      ? `${(v * 100).toFixed(1)}%`
      : v.toLocaleString("en-IN");

/**
 * One measure per day over the report's period (dataviz: one series, so no legend; one navy line; recessive grid;
 * the best day labelled directly; crosshair + tooltip on hover, arrow keys move it). The report table under it has
 * the same numbers, so the chart is described, not duplicated, for screen readers.
 */
export function ReportChart({
  points,
  kind,
  name,
  showTotal = true,
}: {
  points: Point[];
  kind: Kind;
  /** "Sales", "New customers" */
  name: string;
  /** Percent series don't add up. */
  showTotal?: boolean;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(720);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e?.contentRect.width ?? 0);
      if (w > 0) setW(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = points.length;
  const H = W < 480 ? 190 : 240;
  const iw = Math.max(10, W - PAD.left - PAD.right);
  const ih = H - PAD.top - PAD.bottom;
  const max = niceMax(Math.max(0, ...points.map((p) => p.value)));
  const x = (i: number) => PAD.left + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
  const y = (v: number) => PAD.top + ih - (v / max) * ih;
  const path = points
    .map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`)
    .join(" ");
  const area = `${path} L${x(n - 1).toFixed(1)},${PAD.top + ih} L${x(0).toFixed(1)},${PAD.top + ih} Z`;
  const total = points.reduce((a, p) => a + p.value, 0);
  const best = points.reduce((b, p, i) => (p.value > (points[b]?.value ?? -1) ? i : b), 0);
  // Date labels ~90px apart (a label is ~45px wide), counted back from the last day so it is always labelled.
  const step = Math.max(1, Math.ceil(90 / (iw / Math.max(1, n - 1))));
  const h = hover === null ? null : points[hover];

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const d = e.key === "ArrowRight" ? 1 : -1;
      setHover((c) => Math.max(0, Math.min(n - 1, (c ?? (d > 0 ? -1 : n)) + d)));
    } else if (e.key === "Home") setHover(0);
    else if (e.key === "End") setHover(n - 1);
    else if (e.key === "Escape") setHover(null);
  };

  return (
    <figure className="m-0">
      <figcaption className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="text-body-sm font-semibold text-ink">
          {ta("admin.reports.chart.title", { name })}
        </span>
        <span className="text-caption text-ink-3">
          {showTotal ? (
            <>
              <span className="num font-medium text-ink">{full(kind, total)}</span>{" "}
              {ta("admin.reports.chart.total")}
              <span aria-hidden="true"> · </span>
            </>
          ) : null}
          {n ? (
            <span className="num">
              {ta("admin.reports.chart.best", {
                day: DAY.format(at(points[best]!.date)),
                value: short(kind, points[best]!.value),
              })}
            </span>
          ) : null}
        </span>
      </figcaption>
      <div ref={box} className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="block h-auto w-full touch-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy"
          role="img"
          aria-labelledby={`${id}-d`}
          tabIndex={0}
          onKeyDown={onKey}
          onBlur={() => setHover(null)}
          onPointerLeave={() => setHover(null)}
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - r.left) / r.width) * W;
            setHover(Math.max(0, Math.min(n - 1, Math.round(((px - PAD.left) / iw) * (n - 1)))));
          }}
        >
          <desc id={`${id}-d`}>
            {ta("admin.reports.chart.desc", {
              name,
              from: n ? DAY.format(at(points[0]!.date)) : "",
              to: n ? DAY.format(at(points[n - 1]!.date)) : "",
            })}
          </desc>
          <defs>
            <linearGradient id={`${id}-g`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="var(--color-navy)" stopOpacity="0.12" />
              <stop offset="1" stopColor="var(--color-navy)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0, 0.5, 1].map((t) => (
            <g key={t}>
              <line
                x1={PAD.left}
                x2={W - PAD.right}
                y1={y(t * max)}
                y2={y(t * max)}
                stroke="var(--color-line)"
                strokeDasharray={t ? "3 4" : undefined}
              />
              <text
                x={PAD.left - 8}
                y={y(t * max)}
                dy="0.32em"
                textAnchor="end"
                className="fill-ink-3 text-[11px]"
              >
                {short(kind, t * max)}
              </text>
            </g>
          ))}
          {points.map((p, i) =>
            (n - 1 - i) % step === 0 ? (
              <text
                key={p.date}
                x={x(i)}
                y={H - 6}
                textAnchor={i === n - 1 && n > 1 ? "end" : i === 0 ? "start" : "middle"}
                className="fill-ink-3 text-[11px]"
              >
                {DAY.format(at(p.date))}
              </text>
            ) : null,
          )}
          {n > 1 ? <path d={area} fill={`url(#${id}-g)`} /> : null}
          <path
            d={path}
            fill="none"
            stroke="var(--color-navy)"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {/* The best day, labelled directly (one label, not one per point). */}
          {n && points[best]!.value > 0 && hover === null ? (
            <g>
              <circle
                cx={x(best)}
                cy={y(points[best]!.value)}
                r="4"
                fill="var(--color-navy)"
                stroke="var(--color-surface)"
                strokeWidth="2"
              />
              <text
                x={x(best)}
                y={y(points[best]!.value) - 9}
                textAnchor={x(best) / W > 0.85 ? "end" : x(best) / W < 0.15 ? "start" : "middle"}
                className="num fill-ink text-[11px] font-medium"
              >
                {short(kind, points[best]!.value)}
              </text>
            </g>
          ) : null}
          {hover !== null && h ? (
            <g>
              <line
                x1={x(hover)}
                x2={x(hover)}
                y1={PAD.top}
                y2={PAD.top + ih}
                stroke="var(--color-control)"
                strokeDasharray="2 3"
              />
              <circle
                cx={x(hover)}
                cy={y(h.value)}
                r="5"
                fill="var(--color-navy)"
                stroke="var(--color-surface)"
                strokeWidth="2"
              />
            </g>
          ) : null}
        </svg>
        {hover !== null && h ? (
          <div
            role="status"
            className={cn(
              "pointer-events-none absolute top-0 z-10 rounded-sm border border-line bg-surface px-3 py-2 text-caption whitespace-nowrap shadow-e2",
              x(hover) / W > 0.72
                ? "-translate-x-full"
                : x(hover) / W < 0.28
                  ? ""
                  : "-translate-x-1/2",
            )}
            style={{ left: `${(x(hover) / W) * 100}%` }}
          >
            <p className="font-medium text-ink">{WEEKDAY.format(at(h.date))}</p>
            <p className="num mt-0.5 text-ink-2">
              {name}: {full(kind, h.value)}
            </p>
          </div>
        ) : null}
      </div>
    </figure>
  );
}
