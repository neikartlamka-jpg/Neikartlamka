"use client";

import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, useState } from "react";
import type { AdminOverview } from "@toumun/contracts";
import { cn } from "@toumun/ui-web";
import { money, moneyShort } from "@/lib/format";

type Point = AdminOverview["trend"][number];
type Measure = "gmvPaise" | "orders";

/** Drawn at the width it's shown, so the 11px labels stay 11px on phones too. */
const DEFAULT_W = 720;
const PAD = { top: 16, right: 12, bottom: 26, left: 52 };

const day = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const weekday = new Intl.DateTimeFormat("en-IN", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const fmtDay = (d: string) => day.format(new Date(`${d}T00:00:00Z`));

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

/**
 * Sales or orders per day over the last 14 days: one navy series, recessive grid, a crosshair with a
 * tooltip on hover/focus, and the same numbers as a table for screen readers.
 */
export function TrendChart({ data }: { data: Point[] }) {
  const [measure, setMeasure] = useState<Measure>("gmvPaise");
  const [hover, setHover] = useState<number | null>(null);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(DEFAULT_W);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry?.contentRect.width ?? 0);
      if (w > 0) setW(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = W < 480 ? 200 : 250;
  const values = data.map((d) => d[measure]);
  const max = niceMax(Math.max(...values, 0));
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (data.length <= 1 ? iw / 2 : (i / (data.length - 1)) * iw);
  const y = (v: number) => PAD.top + ih - (v / max) * ih;
  const line = data
    .map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d[measure]).toFixed(1)}`)
    .join(" ");
  const area = `${line} L${x(data.length - 1).toFixed(1)},${PAD.top + ih} L${x(0).toFixed(1)},${PAD.top + ih} Z`;
  const ticks = [0, 0.5, 1].map((t) => t * max);
  const label = (v: number) => (measure === "gmvPaise" ? moneyShort(v) : v.toLocaleString("en-IN"));
  const h = hover === null ? null : data[hover];
  const total = values.reduce((a, b) => a + b, 0);
  // Every 2nd day when there's room, fewer on phones (a label needs ~52px); "Today" is always shown.
  const step = Math.max(2, Math.ceil(52 / (iw / Math.max(1, data.length - 1))));
  const last = data.length - 1;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-body-sm text-ink-2">
          <span className="num text-h3 font-semibold text-ink">
            {measure === "gmvPaise" ? moneyShort(total) : total.toLocaleString("en-IN")}
          </span>
          <span className="ml-2">{ta("admin.trend.last14")}</span>
        </p>
        <div
          role="group"
          aria-label={ta("admin.trend.show")}
          className="inline-flex rounded-sm border border-line bg-canvas p-0.5"
        >
          {(
            [
              ["gmvPaise", ta("admin.trend.sales")],
              ["orders", ta("admin.trend.orders")],
            ] as const
          ).map(([m, l]) => (
            <button
              key={m}
              type="button"
              aria-pressed={measure === m}
              onClick={() => setMeasure(m)}
              className={cn(
                "h-8 rounded-xs px-3 text-caption font-medium",
                measure === m ? "bg-surface text-ink shadow-e1" : "text-ink-3 hover:text-ink",
              )}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
      <div className="relative" ref={box}>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-auto w-full touch-none select-none"
          role="img"
          aria-labelledby={`${id}-d`}
          onPointerLeave={() => setHover(null)}
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - r.left) / r.width) * W;
            const i = Math.round(((px - PAD.left) / iw) * (data.length - 1));
            setHover(Math.max(0, Math.min(data.length - 1, i)));
          }}
        >
          <desc id={`${id}-d`}>
            {measure === "gmvPaise" ? ta("admin.trend.descSales") : ta("admin.trend.descOrders")}
          </desc>
          <defs>
            <linearGradient id={`${id}-g`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="var(--color-navy)" stopOpacity="0.14" />
              <stop offset="1" stopColor="var(--color-navy)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={PAD.left}
                x2={W - PAD.right}
                y1={y(t)}
                y2={y(t)}
                stroke="var(--color-line)"
                strokeDasharray={t ? "3 4" : undefined}
              />
              <text
                x={PAD.left - 8}
                y={y(t)}
                dy="0.32em"
                textAnchor="end"
                className="fill-ink-3 text-[11px]"
              >
                {label(t)}
              </text>
            </g>
          ))}
          {data.map((d, i) =>
            (last - i) % step === 0 ? (
              <text
                key={d.date}
                x={x(i)}
                y={H - 6}
                textAnchor={i === last && last > 0 ? "end" : i === 0 ? "start" : "middle"}
                className="fill-ink-3 text-[11px]"
              >
                {i === last ? ta("admin.trend.today") : fmtDay(d.date)}
              </text>
            ) : null,
          )}
          <path d={area} fill={`url(#${id}-g)`} />
          <path
            d={line}
            fill="none"
            stroke="var(--color-navy)"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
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
                cy={y(h[measure])}
                r="5"
                fill="var(--color-navy)"
                stroke="var(--color-surface)"
                strokeWidth="2"
              />
            </g>
          ) : (
            <circle
              cx={x(data.length - 1)}
              cy={y(values.at(-1) ?? 0)}
              r="4"
              fill="var(--color-navy)"
              stroke="var(--color-surface)"
              strokeWidth="2"
            />
          )}
        </svg>
        {hover !== null && h ? (
          <div
            className={cn(
              "pointer-events-none absolute top-0 z-10 rounded-sm border border-line bg-surface px-3 py-2 text-caption whitespace-nowrap shadow-e2",
              // Kept inside the chart at both ends.
              x(hover) / W > 0.75
                ? "-translate-x-full"
                : x(hover) / W < 0.25
                  ? ""
                  : "-translate-x-1/2",
            )}
            style={{ left: `${(x(hover) / W) * 100}%` }}
          >
            <p className="font-medium text-ink">
              {weekday.format(new Date(`${h.date}T00:00:00Z`))}
            </p>
            <p className="num mt-0.5 text-ink-2">
              {ta("admin.trend.tooltip", { amount: money(h.gmvPaise), count: h.orders })}
            </p>
          </div>
        ) : null}
      </div>
      <table className="sr-only">
        <caption>{ta("admin.trend.caption")}</caption>
        <thead>
          <tr>
            <th>{ta("admin.trend.day")}</th>
            <th>{ta("admin.trend.sales")}</th>
            <th>{ta("admin.trend.orders")}</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.date}>
              <td>{fmtDay(d.date)}</td>
              <td>{money(d.gmvPaise)}</td>
              <td>{d.orders}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
