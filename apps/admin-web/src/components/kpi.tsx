/**
 * Headline numbers. Server and client safe.
 *
 *   <KpiRow>
 *     <KpiTile label="Sales today" value={moneyShort(p)} delta={{ now, before }} period="last Friday" href="/sales" />
 *     <KpiTile label="Owed to sellers" value="₹1.2L" hint="Paid out on Monday" tone="warning" />
 *   </KpiRow>
 *
 * `delta` shows +12% / −4% against `before` (green up, red down; `invert` for numbers where down is good, like
 * refunds). Numbers use tabular figures so tiles line up.
 */
import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight } from "@phosphor-icons/react/ssr";
import { ta } from "@toumun/i18n/admin";
import { cn } from "@toumun/ui-web";
import { change } from "@/lib/format";

export function KpiRow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-3 md:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function KpiTile({
  label,
  value,
  hint,
  delta,
  period,
  invert = false,
  tone = "neutral",
  href,
  icon,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  delta?: { now: number; before: number };
  /** "last Friday", "the 7 days before" */
  period?: string;
  /** Lower is better (refunds, late orders). */
  invert?: boolean;
  tone?: "neutral" | "warning" | "danger" | "success";
  href?: string;
  icon?: ReactNode;
}) {
  const c = delta ? change(delta.now, delta.before) : null;
  const good = c ? (invert ? c.pct < 0 : c.pct > 0) : false;
  const body = (
    <>
      <p className="flex items-center gap-1.5 text-caption text-ink-3">
        {icon}
        <span className="min-w-0 truncate">{label}</span>
      </p>
      <p
        className={cn(
          "num text-kpi mt-1 truncate font-semibold",
          tone === "warning"
            ? "text-warning"
            : tone === "danger"
              ? "text-danger"
              : tone === "success"
                ? "text-success"
                : "text-ink",
        )}
      >
        {value}
      </p>
      {c ? (
        <p className="mt-1 flex flex-wrap items-center gap-x-1 text-caption text-ink-3">
          <span
            className={cn(
              "num inline-flex items-center gap-0.5 font-medium",
              c.pct === 0 ? "text-ink-2" : good ? "text-success" : "text-danger",
            )}
          >
            {c.pct === 0 ? null : c.pct > 0 ? (
              <ArrowUpRight size={12} weight="bold" aria-hidden />
            ) : (
              <ArrowDownRight size={12} weight="bold" aria-hidden />
            )}
            {c.text}
          </span>
          {period ? <span>{ta("admin.kpi.vs", { period })}</span> : null}
        </p>
      ) : hint ? (
        <p className="mt-1 truncate text-caption text-ink-3">{hint}</p>
      ) : null}
    </>
  );
  const cls = "block min-w-0 rounded-md border border-line bg-surface px-4 py-3.5";
  return href ? (
    <Link href={href} className={cn(cls, "transition-colors hover:border-control")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}
