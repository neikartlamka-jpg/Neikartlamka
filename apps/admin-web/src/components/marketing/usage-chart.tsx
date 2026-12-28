"use client";

import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@toumun/ui-web";
import { money } from "@/lib/format";

type Day = { date: string; uses: number; discountPaise: number };

const PAD = { top: 12, right: 8, bottom: 24, left: 32 };
const day = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const weekday = new Intl.DateTimeFormat("en-IN", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const at = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00Z`);

/** 1, 2, 5, 10… so the axis shows whole uses. */
function niceMax(v: number) {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

/**
 * Uses per day for the last 30 days: one navy series of thin bars (single series, so no legend), a recessive
 * grid, a tooltip per bar on hover or keyboard focus, and the same numbers as a table for screen readers.
 */
export function UsageChart({ data }: { data: Day[] }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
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

  const H = W < 480 ? 160 : 200;
  const n = Math.max(1, data.length);
  const max = niceMax(Math.max(0, ...data.map((d) => d.uses)));
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const slot = iw / n;
  // 2px surface gap between bars; never wider than 18px so they stay thin.
  const bw = Math.max(2, Math.min(18, slot - 2));
  const x = (i: number) => PAD.left + i * slot + (slot - bw) / 2;
  const y = (v: number) => PAD.top + ih - (v / max) * ih;
  const step = Math.max(1, Math.ceil(64 / slot));
  const last = data.length - 1;
  const h = hover === null ? null : data[hover];
  const total = data.reduce((a, d) => a + d.uses, 0);

  return (
    <div>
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
            const i = Math.floor((px - PAD.left) / slot);
            setHover(i >= 0 && i < data.length ? i : null);
          }}
        >
          <desc id={`${id}-d`}>{ta("admin.coupons.chart.desc", { count: total })}</desc>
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
                x={PAD.left - 6}
                y={y(t * max)}
                dy="0.32em"
                textAnchor="end"
                className="fill-ink-3 text-[11px]"
              >
                {Math.round(t * max)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const top = y(d.uses);
            const hgt = PAD.top + ih - top;
            return (
              <g key={d.date}>
                {hgt > 0 ? (
                  <path
                    // 4px rounded top, square at the baseline.
                    d={`M${x(i)},${PAD.top + ih} V${top + Math.min(4, hgt)} Q${x(i)},${top} ${x(i) + Math.min(4, bw / 2)},${top} H${x(i) + bw - Math.min(4, bw / 2)} Q${x(i) + bw},${top} ${x(i) + bw},${top + Math.min(4, hgt)} V${PAD.top + ih} Z`}
                    className={cn(hover !== null && hover !== i ? "opacity-50" : "")}
                    fill="var(--color-navy)"
                  />
                ) : null}
                {(last - i) % step === 0 ? (
                  <text
                    x={x(i) + bw / 2}
                    y={H - 6}
                    textAnchor={i === last ? "end" : "middle"}
                    className="fill-ink-3 text-[11px]"
                  >
                    {day.format(at(d.date))}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
        {h && hover !== null ? (
          <div
            className={cn(
              "pointer-events-none absolute top-0 z-10 rounded-sm border border-line bg-surface px-3 py-2 text-caption whitespace-nowrap shadow-e2",
              (x(hover) + bw / 2) / W > 0.7
                ? "-translate-x-full"
                : (x(hover) + bw / 2) / W < 0.3
                  ? ""
                  : "-translate-x-1/2",
            )}
            style={{ left: `${((x(hover) + bw / 2) / W) * 100}%` }}
          >
            <p className="font-medium text-ink">{weekday.format(at(h.date))}</p>
            <p className="num mt-0.5 text-ink-2">
              {ta("admin.coupons.chart.tooltip", { count: h.uses, amount: money(h.discountPaise) })}
            </p>
          </div>
        ) : null}
      </div>
      <table className="sr-only">
        <caption>{ta("admin.coupons.chart.caption")}</caption>
        <thead>
          <tr>
            <th scope="col">{ta("admin.coupons.chart.day")}</th>
            <th scope="col">{ta("admin.coupons.kpi.uses")}</th>
            <th scope="col">{ta("admin.coupons.kpi.discount")}</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.date}>
              <td>{day.format(at(d.date))}</td>
              <td>{d.uses}</td>
              <td>{money(d.discountPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
