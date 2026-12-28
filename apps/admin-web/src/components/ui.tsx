import { ta } from "@toumun/i18n/admin";
import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { CaretLeft, CaretRight, ImageSquare } from "@phosphor-icons/react/ssr";
import { cn, type Tone } from "@toumun/ui-web";
import { statusTone, STATUS_LABEL, type OrderStatus } from "@toumun/domain";
import { TabIndicator } from "@/components/tab-indicator";
import { withBase } from "@/lib/base-path";

/* Page chrome ---------------------------------------------------------------- */

export interface Crumb {
  href?: string;
  label: string;
}

/** Title, one plain-language line about the page, breadcrumbs and the page's actions on the right. */
export function PageHeader({
  title,
  description,
  crumbs,
  actions,
  meta,
}: {
  title: ReactNode;
  description?: ReactNode;
  crumbs?: Crumb[];
  actions?: ReactNode;
  meta?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-col gap-3 md:mb-6 md:flex-row md:items-end md:justify-between">
      <div className="min-w-0">
        {crumbs?.length ? (
          <nav aria-label={ta("admin.ui.breadcrumb")} className="mb-1.5">
            <ol className="flex flex-wrap items-center gap-1 text-caption text-ink-3">
              {crumbs.map((c, i) => (
                <li key={c.label} className="flex items-center gap-1">
                  {i > 0 ? <CaretRight size={10} aria-hidden className="text-disabled" /> : null}
                  {c.href ? (
                    <Link href={c.href} className="rounded-xs hover:text-ink hover:underline">
                      {c.label}
                    </Link>
                  ) : (
                    <span aria-current="page">{c.label}</span>
                  )}
                </li>
              ))}
            </ol>
          </nav>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="text-h1 font-semibold tracking-[-0.01em] text-ink">{title}</h1>
          {meta}
        </div>
        {description ? (
          <p className="max-w-2xl mt-1 text-body-sm text-ink-2">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** A white working surface. Borders do the separating; no drop shadows on resting content. */
export function Panel({
  title,
  action,
  children,
  className,
  bodyClassName,
  id,
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
}) {
  return (
    <section
      id={id}
      className={cn("rounded-md border border-line bg-surface", className)}
      aria-labelledby={title && id ? `${id}-title` : undefined}
    >
      {title ? (
        <header className="flex min-h-12 items-center justify-between gap-3 border-b border-line px-4 py-2.5">
          <h2 id={id ? `${id}-title` : undefined} className="text-body-sm font-semibold text-ink">
            {title}
          </h2>
          {action}
        </header>
      ) : null}
      <div className={cn(title ? "p-4" : "", bodyClassName)}>{children}</div>
    </section>
  );
}

/** Label/value pairs for detail pages. */
export function Facts({
  items,
  cols = 2,
}: {
  items: { label: string; value: ReactNode; hint?: string }[];
  cols?: 1 | 2 | 3;
}) {
  return (
    <dl
      className={cn(
        "grid gap-x-6 gap-y-3.5",
        cols === 2 && "sm:grid-cols-2",
        cols === 3 && "sm:grid-cols-2 lg:grid-cols-3",
      )}
    >
      {items.map((f) => (
        <div key={f.label} className="min-w-0">
          <dt className="text-caption text-ink-3">{f.label}</dt>
          <dd className="mt-0.5 text-body-sm break-words text-ink">{f.value ?? "—"}</dd>
          {f.hint ? <dd className="text-caption text-ink-3">{f.hint}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

/* Status --------------------------------------------------------------------- */

const TONE: Record<Tone, string> = {
  neutral: "bg-sunken text-ink-2 ring-line",
  navy: "bg-navy-subtle text-navy ring-navy/15",
  success: "bg-success-subtle text-success ring-success/15",
  warning: "bg-warning-subtle text-warning ring-warning/15",
  danger: "bg-danger-subtle text-danger ring-danger/15",
  info: "bg-info-subtle text-info ring-info/15",
};
const DOT: Record<Tone, string> = {
  neutral: "bg-control",
  navy: "bg-navy",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
};

/** Status always shows a dot + words, never colour alone. */
export function Chip({
  tone = "neutral",
  children,
  className,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-caption font-medium whitespace-nowrap ring-1 ring-inset",
        TONE[tone],
        className,
      )}
    >
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", DOT[tone])} />
      {children}
    </span>
  );
}

export const OrderChip = ({ status }: { status: OrderStatus }) => (
  <Chip tone={statusTone(status)}>{STATUS_LABEL[status]}</Chip>
);

export const SELLER_STATUS: Record<string, { label: string; tone: Tone }> = {
  // The client's names (phase1plan.md 8.1), shared with the seller website and app.
  draft: { label: ta("admin.sellers.status.draft"), tone: "neutral" },
  kyc_pending: { label: ta("admin.sellers.status.kycPending"), tone: "info" },
  needs_changes: { label: ta("admin.sellers.status.needsChanges"), tone: "warning" },
  active: { label: ta("admin.sellers.status.active"), tone: "success" },
  suspended: { label: ta("admin.sellers.status.suspended"), tone: "danger" },
  rejected: { label: ta("admin.sellers.status.rejected"), tone: "danger" },
};
export const SellerChip = ({ status }: { status: string }) => {
  const s = SELLER_STATUS[status] ?? { label: status, tone: "neutral" as Tone };
  return <Chip tone={s.tone}>{s.label}</Chip>;
};

export const PRODUCT_STATUS: Record<string, { label: string; tone: Tone }> = {
  draft: { label: ta("admin.products.status.draft"), tone: "neutral" },
  pending_review: { label: ta("admin.products.status.pendingReview"), tone: "info" },
  active: { label: ta("admin.products.status.active"), tone: "success" },
  rejected: { label: ta("admin.products.status.rejected"), tone: "danger" },
  archived: { label: ta("admin.products.status.archived"), tone: "neutral" },
};
export const ProductChip = ({ status, pending }: { status: string; pending?: boolean }) => {
  const s = PRODUCT_STATUS[status] ?? { label: status, tone: "neutral" as Tone };
  return (
    <span className="inline-flex flex-wrap gap-1.5">
      <Chip tone={s.tone}>{s.label}</Chip>
      {pending ? <Chip tone="warning">{ta("admin.products.status.editPending")}</Chip> : null}
    </span>
  );
};

export const PROMO_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending_review: { label: ta("admin.promotions.status.pendingReview"), tone: "info" },
  approved: { label: ta("admin.promotions.status.approved"), tone: "success" },
  rejected: { label: ta("admin.promotions.status.rejected"), tone: "danger" },
  ended: { label: ta("admin.promotions.status.ended"), tone: "neutral" },
};

export const PAYMENT_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: ta("admin.payment.status.pending"), tone: "warning" },
  paid: { label: ta("admin.payment.status.paid"), tone: "success" },
  failed: { label: ta("admin.payment.status.failed"), tone: "danger" },
  refunded: { label: ta("admin.payment.status.refunded"), tone: "neutral" },
  partially_refunded: { label: ta("admin.payment.status.partiallyRefunded"), tone: "neutral" },
  cod_pending: { label: ta("admin.payment.status.codPending"), tone: "navy" },
  cod_collected: { label: ta("admin.payment.status.codCollected"), tone: "success" },
};
/**
 * Payment state. `closed` = every shop part was cancelled or rejected: then nothing is owed,
 * so "Cash due" / "Unpaid" would send staff chasing money that is not coming.
 */
export const PaymentChip = ({ status, closed = false }: { status: string; closed?: boolean }) => {
  const s =
    closed && status === "cod_pending"
      ? { label: ta("admin.payment.status.noCashDue"), tone: "neutral" as Tone }
      : closed && status === "pending"
        ? { label: ta("admin.payment.status.notPaid"), tone: "neutral" as Tone }
        : (PAYMENT_STATUS[status] ?? { label: status, tone: "neutral" as Tone });
  return <Chip tone={s.tone}>{s.label}</Chip>;
};

/* Filters, tables, paging ------------------------------------------------------ */

/** Status filters as links, so every view has its own URL and the browser back button works. */
export function FilterTabs({
  tabs,
  label,
}: {
  tabs: { href: string; label: string; count?: number; current: boolean; urgent?: boolean }[];
  label: string;
}) {
  return (
    <nav aria-label={label} className="-mx-4 scrollbar-none overflow-x-auto px-4 md:mx-0 md:px-0">
      <ul className="group relative flex min-w-max gap-1 border-b border-line">
        {tabs.map((t) => (
          <li key={t.href}>
            <Link
              href={t.href}
              aria-current={t.current ? "page" : undefined}
              className={cn(
                "relative inline-flex h-11 items-center gap-2 rounded-t-sm px-3 text-body-sm whitespace-nowrap transition-colors",
                t.current
                  ? "font-semibold text-ink after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-navy group-data-[slide]:after:hidden"
                  : "text-ink-2 hover:bg-sunken/60 hover:text-ink",
              )}
            >
              {t.label}
              {t.count !== undefined ? (
                <span
                  className={cn(
                    "num inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-micro font-semibold",
                    t.urgent && t.count > 0
                      ? "bg-navy text-white"
                      : t.current
                        ? "bg-ink text-white"
                        : "bg-sunken text-ink-2",
                  )}
                >
                  {t.count.toLocaleString("en-IN")}
                </span>
              ) : null}
            </Link>
          </li>
        ))}
        <TabIndicator />
      </ul>
    </nav>
  );
}

/** Dense index table: sticky header, quiet row hover, numbers right-aligned. Wrap rows in <tr className={rowClass}>. */
export function Table({
  head,
  children,
  caption,
  className,
  fit = false,
}: {
  head: ReactNode;
  children: ReactNode;
  caption: string;
  className?: string;
  /** Few columns on phones: size to the content instead of scrolling a 36rem-wide table. */
  fit?: boolean;
}) {
  return (
    // Scrolls sideways until xl: below that the sidebar and a wide table don't both fit. A scroll box can't
    // have a sticky header, so the header sticks from xl. Focusable so keyboard users can scroll it too.
    // `relative` keeps absolutely placed bits (sr-only labels) inside the scroll box.
    <div
      role="region"
      aria-label={caption}
      // A scroll box must be focusable for keyboard scrolling (WCAG 2.1.1, axe scrollable-region-focusable).
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      className={cn("relative -outline-offset-2 max-xl:overflow-x-auto", className)}
    >
      <table
        className={cn(
          "w-full border-separate border-spacing-0 text-left text-body-sm",
          !fit && "max-md:min-w-[36rem]",
        )}
      >
        <caption className="sr-only">{caption}</caption>
        <thead className="xl:sticky xl:top-14 xl:z-10">
          <tr className="[&>th]:bg-head [&>th]:h-10 [&>th]:border-b [&>th]:border-line [&>th]:px-3 [&>th]:text-caption [&>th]:font-medium [&>th]:whitespace-nowrap [&>th]:text-ink-3 [&>th:first-child]:pl-4 [&>th:last-child]:pr-4">
            {head}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
export const rowClass =
  "group [&>td]:border-b [&>td]:border-line/70 [&>td]:px-3 [&>td]:py-2.5 [&>td]:align-middle [&>td:first-child]:pl-4 [&>td:last-child]:pr-4 hover:[&>td]:bg-row-hover last:[&>td]:border-b-0";

export function Pagination({
  page,
  pageSize,
  total,
  hrefFor,
}: {
  page: number;
  pageSize: number;
  total: number;
  hrefFor: (page: number) => string;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const btn =
    "inline-flex size-9 items-center justify-center rounded-sm border border-line bg-surface text-ink-2 hover:border-control hover:text-ink";
  // No more pages this way: the disabled colour token, not opacity (opacity also fades the border and frame).
  const off = "pointer-events-none bg-sunken text-disabled";
  return (
    <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-caption text-ink-3">
      <span className="num">
        {ta("admin.ui.range", {
          from: from.toLocaleString("en-IN"),
          to: to.toLocaleString("en-IN"),
          total: total.toLocaleString("en-IN"),
        })}
      </span>
      <div className="flex items-center gap-1.5">
        {page > 1 ? (
          <Link href={hrefFor(page - 1)} className={btn} aria-label={ta("admin.ui.prevPage")}>
            <CaretLeft size={14} aria-hidden />
          </Link>
        ) : (
          <span className={cn(btn, off)} aria-hidden>
            <CaretLeft size={14} />
          </span>
        )}
        <span className="num px-1.5">{ta("admin.ui.pageOf", { page, pages })}</span>
        {page < pages ? (
          <Link href={hrefFor(page + 1)} className={btn} aria-label={ta("admin.ui.nextPage")}>
            <CaretRight size={14} aria-hidden />
          </Link>
        ) : (
          <span className={cn(btn, off)} aria-hidden>
            <CaretRight size={14} />
          </span>
        )}
      </div>
    </div>
  );
}

/** Builds a URL from the current filters with some changed (undefined/"" removes a key). */
export function withParams(
  path: string,
  current: Record<string, string | undefined>,
  change: Record<string, string | number | undefined>,
) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...current, ...change }))
    if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}

/** One-line first-run/empty message that says what happens next. */
export function Empty({
  title,
  body,
  action,
  icon,
}: {
  title: string;
  body?: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-1.5 px-6 py-14 text-center">
      {icon ? <div className="mb-2 text-control">{icon}</div> : null}
      <p className="text-body font-semibold text-ink">{title}</p>
      {body ? <p className="max-w-sm text-body-sm text-ink-2">{body}</p> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

/** Product photo from the media service, or a quiet placeholder. */
export function Thumb({
  imageKey,
  alt = "",
  size = 40,
  className,
}: {
  imageKey: string | null;
  alt?: string;
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-sm border border-line bg-sunken",
        className,
      )}
      style={{ width: size, height: size }}
    >
      {imageKey ? (
        <Image src={imageKey} alt={alt} fill sizes={`${size * 2}px`} className="object-cover" />
      ) : (
        <ImageSquare size={Math.round(size / 2.2)} aria-hidden className="text-control" />
      )}
    </span>
  );
}

/** Small round monogram for people and shops. */
export function Monogram({ name, className }: { name: string; className?: string }) {
  const initials =
    name
      .split(/\s+/)
      // Words, not "(rider)" or "&": the first letter or digit of each.
      .map((w) => /[\p{L}\p{N}]/u.exec(w)?.[0])
      .filter((c): c is string => Boolean(c))
      .slice(0, 2)
      .map((c) => c.toUpperCase())
      .join("") || "?";
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-navy-subtle text-caption font-semibold text-navy",
        className,
      )}
    >
      {initials}
    </span>
  );
}

/** A search box that submits as a GET form, so results are linkable. Hidden inputs keep the other filters. */
export function SearchForm({
  action,
  q,
  placeholder,
  keep = {},
}: {
  action: string;
  q?: string;
  placeholder: string;
  keep?: Record<string, string | undefined>;
}) {
  return (
    <form action={withBase(action)} role="search" className="md:max-w-xs relative w-full">
      {Object.entries(keep).map(([k, v]) =>
        v ? <input key={k} type="hidden" name={k} value={v} /> : null,
      )}
      <label htmlFor={`q-${action}`} className="sr-only">
        {placeholder}
      </label>
      <svg
        aria-hidden="true"
        viewBox="0 0 256 256"
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 fill-ink-3"
      >
        <path d="M229.66 218.34 179.6 168.28a88.21 88.21 0 1 0-11.32 11.31l50.06 50.07a8 8 0 0 0 11.32-11.32ZM40 112a72 72 0 1 1 72 72 72.08 72.08 0 0 1-72-72Z" />
      </svg>
      <input
        id={`q-${action}`}
        name="q"
        type="search"
        defaultValue={q}
        placeholder={placeholder}
        autoComplete="off"
        className="h-10 w-full rounded-sm border border-line bg-surface pr-3 pl-9 text-body-sm text-ink placeholder:text-ink-3 hover:border-control"
      />
    </form>
  );
}
