"use client";

import { useRouter } from "next/navigation";
import { createContext, use, useEffect, useRef, useState, useTransition } from "react";
import { buttonClass, cn } from "@toumun/ui-web";
import { useT } from "@toumun/i18n/react";
import { clientApi } from "@/lib/client-api";
import { formToSP, parseListing } from "@/lib/listing";

/** What the listing is, so the phone sheet can count results for the filters being chosen. */
export type CountQuery = { q: string } | { path: string[] };

/** Live result count for the pending filters; null while counting or when it couldn't be counted. */
const PendingCount = createContext<number | null>(null);

/**
 * The filters' GET form. Without JavaScript it submits normally. With it, on large screens every
 * change applies by itself after 300 ms (no "Apply" step), updating the URL in place; on phones the
 * sheet's "Show N results" button applies them, so the grid doesn't jump while you're choosing.
 */
export function FilterForm({
  base,
  auto,
  className,
  count,
  initialCount,
  children,
}: {
  base: string;
  auto: boolean;
  className?: string;
  /** Phone sheet: count results live for the apply button. */
  count?: CountQuery & { point?: { lng: number; lat: number } };
  initialCount?: number;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const ref = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countSeq = useRef(0);
  const [pending, start] = useTransition();
  const [pendingCount, setPendingCount] = useState<number | null>(initialCount ?? null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (countTimer.current) clearTimeout(countTimer.current);
    },
    [],
  );

  const go = () => {
    const form = ref.current;
    if (!form) return;
    const q = new URLSearchParams();
    for (const [k, v] of new FormData(form)) if (typeof v === "string" && v !== "") q.append(k, v);
    const qs = q.toString();
    start(() => router.replace(qs ? `${base}?${qs}` : base, { scroll: false }));
  };

  const recount = () => {
    const form = ref.current;
    if (!form || !count) return;
    setPendingCount(null);
    if (countTimer.current) clearTimeout(countTimer.current);
    const seq = ++countSeq.current;
    countTimer.current = setTimeout(async () => {
      const { filters } = parseListing(formToSP(new FormData(form)));
      try {
        const r =
          "path" in count
            ? await clientApi.catalog.category({
                path: count.path,
                point: count.point,
                filters,
                limit: 1,
              })
            : await clientApi.catalog.search({ q: count.q, point: count.point, filters, limit: 1 });
        if (seq === countSeq.current) setPendingCount(r.page.total);
      } catch {
        /* Leave the button as "Show results". */
      }
    }, 350);
  };

  return (
    <PendingCount value={pendingCount}>
      <form
        ref={ref}
        action={base}
        method="get"
        aria-busy={pending || undefined}
        data-auto={auto ? "" : undefined}
        className={cn("group/filters", className)}
        onChange={() => {
          if (!auto) {
            recount();
            return;
          }
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(go, 300);
        }}
        onSubmit={(e) => {
          e.preventDefault();
          go();
          // Close the phone sheet (a <details>) once results are on their way.
          ref.current?.closest("details")?.removeAttribute("open");
        }}
      >
        {children}
      </form>
    </PendingCount>
  );
}

/** The sheet's apply button: "Show 23 results" once counted, "Show results" otherwise. */
export function ShowResultsButton({ size }: { size: "md" | "lg" }) {
  const t = useT();
  const n = use(PendingCount);
  return (
    <button type="submit" className={buttonClass({ full: true, size })}>
      {n == null ? t("web.filter.showResults") : t("web.filter.showCount", { count: n })}
    </button>
  );
}
