"use client";

import Link from "@/components/link";
import { useEffect, useRef, useState } from "react";
import { MagnifyingGlass, X } from "@/components/icons";
import { cn } from "@toumun/ui-web";
import type { ProductCard } from "@toumun/contracts";
import { useT } from "@toumun/i18n/react";
import { ProductGrid } from "./product-card";

interface Section {
  name: string;
  slug: string;
  items: ProductCard[];
}

/**
 * The shop's catalogue: in-shop search, aisle navigation (sticky chips on phones, a sticky side list
 * on desktop) and one dense grid per aisle. `aside` renders under the desktop aisle list.
 */
export function ShopMenu({
  sections,
  shopName,
  aside,
}: {
  sections: Section[];
  shopName: string;
  aside?: React.ReactNode;
}) {
  const t = useT();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(sections[0]?.slug ?? "");
  const tabsRef = useRef<HTMLUListElement>(null);
  const term = q.trim().toLowerCase();
  const shown = sections
    .map((s) => ({
      ...s,
      items: term ? s.items.filter((p) => p.title.toLowerCase().includes(term)) : s.items,
    }))
    .filter((s) => s.items.length > 0);
  const total = sections.reduce((n, s) => n + s.items.length, 0);
  const matched = shown.reduce((n, s) => n + s.items.length, 0);

  useEffect(() => {
    const els = sections
      .map((s) => document.getElementById(`sec-${s.slug}`))
      .filter((e): e is HTMLElement => !!e);
    const io = new IntersectionObserver(
      (entries) => {
        const top = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActive(top.target.id.slice(4));
      },
      { rootMargin: "-160px 0px -55% 0px" },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [sections, term]);

  useEffect(() => {
    const tab = tabsRef.current?.querySelector<HTMLElement>(`[data-slug="${active}"]`);
    tab?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
  }, [active]);

  const search = (
    <label className="relative block">
      <span className="sr-only">{t("web.shop.searchIn", { shop: shopName })}</span>
      <MagnifyingGlass
        size={18}
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3"
      />
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={t("web.shop.searchPlaceholder", { count: total, shop: shopName })}
        className="h-11 w-full rounded-sm border border-control bg-surface pr-10 pl-10 text-body text-ink placeholder:text-ink-3 hover:border-ink [&::-webkit-search-cancel-button]:hidden"
      />
      {q ? (
        <button
          type="button"
          onClick={() => setQ("")}
          aria-label={t("search.clear")}
          className="absolute top-1/2 right-1 inline-flex size-9 -translate-y-1/2 items-center justify-center rounded-xs text-ink-3 hover:bg-sunken"
        >
          <X size={16} aria-hidden />
        </button>
      ) : null}
    </label>
  );

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-[15rem_minmax(0,1fr)] lg:items-start">
      {/* Desktop: aisle list + shop facts */}
      <aside className="hidden flex-col gap-3 lg:sticky lg:top-[121px] lg:flex">
        <nav
          aria-label={t("web.shop.aislesNav")}
          className="rounded-md bg-surface p-2 shadow-e1 ring-1 ring-line/70"
        >
          <p className="px-2 pt-1.5 pb-2 text-body-sm font-semibold text-ink">{t("web.shop.aisles")}</p>
          <ul>
            {shown.map((s) => (
              <li key={s.slug}>
                <a
                  href={`#sec-${s.slug}`}
                  aria-current={active === s.slug ? "true" : undefined}
                  className={cn(
                    "flex h-10 items-center justify-between gap-2 rounded-sm border-l-2 px-2.5 text-body-sm transition-colors",
                    active === s.slug
                      ? "border-navy bg-navy-subtle font-semibold text-navy"
                      : "border-transparent text-ink-2 hover:bg-sunken hover:text-ink",
                  )}
                >
                  <span className="truncate">{s.name}</span>
                  <span className="text-caption tabular-nums">{s.items.length}</span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
        {aside}
      </aside>

      <div className="min-w-0">
        {/* Search (all sizes) + aisle chips (phones), pinned under the header */}
        <div className="backdrop-blur sticky top-[54px] z-30 -mx-4 bg-canvas/95 px-4 pt-2 pb-1 md:-mx-6 md:px-6 lg:static lg:mx-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
          {search}
          <nav aria-label={t("web.shop.aisles")} className="lg:hidden">
            <ul ref={tabsRef} className="flex scrollbar-none gap-1.5 overflow-x-auto py-2">
              {shown.map((s) => (
                <li key={s.slug} className="shrink-0">
                  <a
                    href={`#sec-${s.slug}`}
                    data-slug={s.slug}
                    aria-current={active === s.slug ? "true" : undefined}
                    className={cn(
                      "inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-body-sm font-medium transition-colors",
                      active === s.slug
                        ? "border-navy bg-navy text-white"
                        : "border-line bg-surface text-ink hover:border-ink",
                    )}
                  >
                    {s.name}
                    <span
                      className={cn(
                        "tabular-nums",
                        active === s.slug ? "text-white/75" : "text-ink-3",
                      )}
                    >
                      {s.items.length}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <p className="sr-only" aria-live="polite">
          {term ? t("web.shop.matches", { matched, total }) : ""}
        </p>

        {shown.length === 0 ? (
          <div className="mt-3 rounded-md bg-surface px-6 py-14 text-center shadow-e1 ring-1 ring-line/70">
            <p className="text-h3 font-semibold text-ink">{t("web.shop.nothingCalled", { q })}</p>
            <p className="mt-1 text-body-sm text-ink-2">
              {t("web.shop.tryShorter")}
            </p>
            <Link
              href={`/search?q=${encodeURIComponent(q)}`}
              className="mt-4 inline-flex h-11 items-center rounded-sm px-3 text-body-sm font-semibold text-navy hover:bg-navy-subtle"
            >
              {t("web.shop.searchAll", { q })}
            </Link>
          </div>
        ) : null}

        <div className="flex flex-col gap-3 lg:mt-3">
          {shown.map((s) => (
            <section
              key={s.slug}
              id={`sec-${s.slug}`}
              aria-labelledby={`h-${s.slug}`}
              className="scroll-mt-[160px] rounded-md bg-surface shadow-e1 ring-1 ring-line/70 lg:scroll-mt-[190px]"
            >
              <h2
                id={`h-${s.slug}`}
                className="flex items-baseline gap-2 px-3 pt-3.5 pb-3 text-h3 font-semibold text-ink sm:px-5 sm:text-h2"
              >
                {s.name}{" "}
                <span className="font-normal text-body-sm text-ink-3 tabular-nums">
                  {t("web.shop.itemCount", { count: s.items.length })}
                </span>
              </h2>
              <div className="px-1.5 pb-3 sm:px-3 sm:pb-4">
                <ProductGrid items={s.items} className="xl:grid-cols-4 2xl:grid-cols-5" />
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
