import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, CaretRight } from "@phosphor-icons/react/ssr";
import { cn } from "@toumun/ui-web";
import { TabIndicator } from "@/components/tab-indicator";
import { ts } from "@toumun/i18n/seller";

/**
 * The building blocks every Seller Hub page shares: page header, panels, KPI tiles,
 * link tabs with counts and status chips. Server-safe (no hooks).
 */

export interface Crumb {
  href: string;
  label: string;
}

/** Title on the left, the page's actions on the right. Breadcrumbs above when the page sits under another. */
export function PageHeader({
  title,
  description,
  crumbs,
  actions,
  className,
}: {
  title: string;
  description?: ReactNode;
  crumbs?: Crumb[];
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("mb-5 md:mb-6", className)}>
      {crumbs?.length ? (
        <nav aria-label={ts("seller.shell.breadcrumb")} className="mb-1.5">
          <ol className="flex flex-wrap items-center gap-1 text-caption text-ink-3">
            {crumbs.map((c) => (
              <li key={c.href} className="inline-flex items-center gap-1">
                <Link href={c.href} className="rounded-xs hover:text-ink hover:underline">
                  {c.label}
                </Link>
                <CaretRight size={12} aria-hidden />
              </li>
            ))}
          </ol>
        </nav>
      ) : null}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-h1 font-semibold tracking-[-0.01em] text-ink">{title}</h1>
          {description ? (
            <p className="max-w-3xl mt-0.5 text-body-sm text-ink-2">{description}</p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">{actions}</div>
        ) : null}
      </div>
    </header>
  );
}

/** A white block with an optional titled header bar. */
export function Panel({
  title,
  id,
  description,
  action,
  children,
  className,
  bodyClassName,
}: {
  title?: string;
  id?: string;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section
      aria-labelledby={title && id ? id : undefined}
      className={cn("min-w-0 rounded-sm border border-line bg-surface", className)}
    >
      {title ? (
        <div className="flex min-h-12 items-center justify-between gap-3 border-b border-line px-4 py-2">
          <div className="min-w-0">
            <h2 id={id} className="text-body-sm font-semibold text-ink">
              {title}
            </h2>
            {description ? <p className="text-caption text-ink-3">{description}</p> : null}
          </div>
          {action}
        </div>
      ) : null}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

/** A small text link with a caret, for "View all" in panel headers. */
export function PanelLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="-mr-2 inline-flex h-9 shrink-0 items-center gap-1 rounded-xs px-2 text-caption font-medium text-navy hover:bg-navy-subtle"
    >
      {children}
      <CaretRight size={12} weight="bold" aria-hidden />
    </Link>
  );
}

/** Change against the previous period. Up is good for every figure we show. */
export function Delta({ now, before, period }: { now: number; before: number; period: string }) {
  const label = ts("seller.shell.vsPeriod", { period });
  if (before === 0)
    return (
      <span className="text-caption text-ink-3">{ts("seller.shell.noneInPeriod", { period })}</span>
    );
  const pct = Math.round(((now - before) / before) * 100);
  const up = pct >= 0;
  return (
    <span className="inline-flex items-center gap-1 text-caption">
      <span
        className={cn(
          "inline-flex items-center gap-0.5 rounded-xs px-1 font-semibold tabular-nums",
          up ? "bg-success-subtle text-success" : "bg-danger-subtle text-danger",
        )}
      >
        {up ? (
          <ArrowUpRight size={12} weight="bold" aria-hidden />
        ) : (
          <ArrowDownRight size={12} weight="bold" aria-hidden />
        )}
        <span className="sr-only">{up ? ts("seller.shell.up") : ts("seller.shell.down")} </span>
        {Math.abs(pct)}%
      </span>
      <span className="text-ink-3">{label}</span>
    </span>
  );
}

/** One figure in a KPI strip. */
export function Kpi({
  label,
  value,
  sub,
  href,
  chart,
}: {
  label: string;
  value: string;
  sub?: ReactNode;
  href?: string;
  chart?: ReactNode;
}) {
  const body = (
    <>
      <span className="text-caption font-medium text-ink-2">{label}</span>
      <span className="mt-1 flex items-end justify-between gap-3">
        <span className="text-h2 leading-7 font-semibold text-ink tabular-nums">{value}</span>
        {chart}
      </span>
      {sub ? <span className="mt-1 block min-h-4">{sub}</span> : null}
    </>
  );
  const cls = "flex min-w-0 flex-col bg-surface px-4 py-3.5";
  return href ? (
    <Link href={href} className={cn(cls, "transition-colors duration-100 hover:bg-canvas")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** KPI tiles joined into one strip with hairline dividers, Seller-Central style. */
export function KpiStrip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-line bg-line md:grid-cols-4",
        className,
      )}
    >
      {children}
    </div>
  );
}

export interface TabItem {
  key: string;
  label: string;
  href: string;
  count?: number | null;
  /** Count shown in navy: work waiting. */
  urgent?: boolean;
}

/** Underlined link tabs with counts. Scrolls sideways on small screens. */
export function LinkTabs({
  label,
  items,
  current,
  className,
}: {
  label: string;
  items: TabItem[];
  current: string;
  className?: string;
}) {
  return (
    <nav
      aria-label={label}
      className={cn("-mx-4 scrollbar-none overflow-x-auto px-4 md:mx-0 md:px-0", className)}
    >
      <ul className="group relative flex min-w-max gap-1 border-b border-line">
        {items.map((t) => {
          const on = t.key === current;
          return (
            <li key={t.key}>
              <Link
                href={t.href}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "-mb-px inline-flex h-11 items-center gap-2 rounded-t-xs border-b-2 px-3 text-body-sm whitespace-nowrap transition-colors duration-150",
                  on
                    ? "border-navy font-semibold text-navy group-data-[slide]:border-transparent"
                    : "border-transparent text-ink-2 hover:border-line hover:text-ink",
                )}
              >
                {t.label}
                {t.count != null ? (
                  <span
                    className={cn(
                      "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-caption font-semibold tabular-nums",
                      t.urgent && t.count > 0 ? "bg-navy text-white" : "bg-sunken text-ink-2",
                    )}
                  >
                    {t.count}
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
        <TabIndicator />
      </ul>
    </nav>
  );
}

export type ChipTone = "neutral" | "navy" | "success" | "warning" | "danger" | "info";
const CHIP: Record<ChipTone, string> = {
  neutral: "bg-sunken text-ink-2 before:bg-ink-3",
  navy: "bg-navy-subtle text-navy before:bg-navy",
  success: "bg-success-subtle text-success before:bg-success",
  warning: "bg-warning-subtle text-warning before:bg-warning",
  danger: "bg-danger-subtle text-danger before:bg-danger",
  info: "bg-info-subtle text-info before:bg-info",
};

/** Status with a dot, so it never relies on colour alone (the text says it). */
export function Chip({
  tone = "neutral",
  children,
  className,
}: {
  tone?: ChipTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-caption font-medium whitespace-nowrap before:size-1.5 before:rounded-full before:content-['']",
        CHIP[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Empty state that says what will appear here and what to do next. */
export function Empty({
  title,
  body,
  action,
  icon,
  className,
}: {
  title: string;
  body?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center px-6 py-12 text-center", className)}>
      {icon ? (
        <span className="mb-3 inline-flex size-12 items-center justify-center rounded-full bg-canvas text-ink-3">
          {icon}
        </span>
      ) : null}
      <p className="text-body font-semibold text-ink">{title}</p>
      {body ? <p className="max-w-sm mt-1 text-body-sm text-ink-2">{body}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

/** Table cell classes, so every table lines up the same way. */
export const th =
  "sticky top-0 z-[1] h-10 border-b border-line bg-canvas px-4 text-left text-caption font-medium whitespace-nowrap text-ink-2";
export const td = "px-4 py-3 align-middle";
