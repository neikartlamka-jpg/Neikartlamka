"use client";

// A client module: client rows (recently viewed, buy again) use it too; this lets "See all" follow the language.
import Link from "@/components/link";
import { useT } from "@toumun/i18n/react";
import { CaretRight } from "@/components/icons";
import { cn } from "@toumun/ui-web";

/**
 * A white "shelf" on the grey canvas: the building block of every browse page.
 * Title on the left, an optional "See all" on the right, content below.
 */
export function Shelf({
  id,
  title,
  note,
  href,
  hrefLabel,
  className,
  bodyClassName,
  hideTitle = false,
  children,
}: {
  /** Keep the heading for screen readers only (e.g. the category strip). */
  hideTitle?: boolean;
  id: string;
  title: React.ReactNode;
  note?: React.ReactNode;
  href?: string;
  hrefLabel?: string;
  className?: string;
  bodyClassName?: string;
  children: React.ReactNode;
}) {
  const t = useT();
  const label = hrefLabel ?? t("web.browse.seeAll");
  return (
    <section
      aria-labelledby={id}
      className={cn("rounded-md bg-surface shadow-e1 ring-1 ring-line/70", className)}
    >
      <div
        className={cn(
          "flex items-end justify-between gap-4 px-3 pt-3.5 pb-3 sm:px-5 sm:pt-4",
          hideTitle && "sr-only",
        )}
      >
        <div className="min-w-0">
          <h2 id={id} className="text-h3 font-semibold text-ink sm:text-h2">
            {title}
          </h2>
          {note ? <p className="mt-0.5 text-caption text-ink-3 sm:text-body-sm">{note}</p> : null}
        </div>
        {href ? (
          <Link
            href={href}
            className="-mr-2 inline-flex h-10 shrink-0 items-center gap-0.5 rounded-sm px-2 text-body-sm font-medium text-navy hover:bg-navy-subtle"
            aria-label={
              typeof title === "string" ? t("web.browse.seeAllLabel", { label, title }) : label
            }
          >
            {label} <CaretRight size={14} weight="bold" aria-hidden />
          </Link>
        ) : null}
      </div>
      <div className={cn("px-3 pb-4 sm:px-5 sm:pb-5", bodyClassName)}>{children}</div>
    </section>
  );
}
