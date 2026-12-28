"use client";

import { Fragment, useEffect, useId, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ClockCounterClockwise, MagnifyingGlass, TrendUp, X } from "@/components/icons";
import { cn } from "@toumun/ui-web";
import { useT } from "@toumun/i18n/react";
import { clientApi } from "@/lib/client-api";
import { clearSearches, loadSearches, recordSearch } from "@/lib/history";

interface Suggestions {
  products: { title: string; slug: string }[];
  categories: { name: string; href: string }[];
  stores: { name: string; slug: string }[];
}
type Option = {
  kind: "Product" | "Category" | "Shop" | "Recent" | "Popular";
  label: string;
  href: string;
};

/** What people around here search for most. Fetched once per visit; public and the same for everyone. */
let popularCache: Promise<string[]> | null = null;
const loadPopular = () =>
  (popularCache ??= clientApi.engagement.popularSearches({ limit: 6 }).catch(() => {
    popularCache = null;
    return [];
  }));

const searchHref = (q: string) => `/search?q=${encodeURIComponent(q)}`;

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

/**
 * Search with an accessible combobox (ARIA 1.2 pattern). A plain GET form underneath,
 * so search still works before JavaScript loads.
 */
export function SearchBox({
  className,
  onDark = false,
  signedIn = false,
}: {
  className?: string;
  onDark?: boolean;
  /** Signed in: recent searches come from the account; otherwise from this device. */
  signedIn?: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams();
  const urlQ = params.get("q") ?? "";
  const [q, setQ] = useState(urlQ);
  const [seenUrlQ, setSeenUrlQ] = useState(urlQ);
  const [fetched, setFetched] = useState<{ term: string; options: Option[] }>({
    term: "",
    options: [],
  });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [recent, setRecent] = useState<string[] | null>(null);
  const [popular, setPopular] = useState<string[]>([]);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  // Follow the URL when it changes (e.g. back button), without an effect.
  if (urlQ !== seenUrlQ) {
    setSeenUrlQ(urlQ);
    setQ(urlQ);
  }
  const term = q.trim();
  const showingRecent = term.length < 2;
  const recentLower = new Set((recent ?? []).map((r) => r.toLowerCase()));
  const options: Option[] = showingRecent
    ? [
        ...(recent ?? []).map((r) => ({ kind: "Recent" as const, label: r, href: searchHref(r) })),
        ...popular
          .filter((p) => !recentLower.has(p.toLowerCase()))
          .map((p) => ({ kind: "Popular" as const, label: p, href: searchHref(p) })),
      ]
    : fetched.term === term
      ? fetched.options
      : [];

  const go = (href: string, query?: string) => {
    setOpen(false);
    if (query) {
      void recordSearch(query, signedIn);
      setRecent(null);
    }
    router.push(href);
  };

  useEffect(() => {
    if (term.length < 2) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`${API}/rpc/catalog/suggest`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ json: { q: term } }),
          signal: ctrl.signal,
        });
        const { json } = (await res.json()) as { json: Suggestions };
        setFetched({
          term,
          options: [
            ...json.categories.map((c) => ({
              kind: "Category" as const,
              label: c.name,
              href: c.href,
            })),
            ...json.products.map((p) => ({
              kind: "Product" as const,
              label: p.title,
              href: `/p/${p.slug}`,
            })),
            ...json.stores.map((s) => ({
              kind: "Shop" as const,
              label: s.name,
              href: `/s/${s.slug}`,
            })),
          ],
        });
        setActive(-1);
      } catch {
        /* offline or aborted: the form still submits */
      }
    }, 180);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [term]);

  const showList = open && options.length > 0;

  return (
    <form
      role="search"
      action="/search"
      className={cn("relative", className)}
      onSubmit={(e) => {
        e.preventDefault();
        const pick = options[active];
        if (pick)
          go(pick.href, pick.kind === "Recent" || pick.kind === "Popular" ? pick.label : undefined);
        else if (q.trim()) go(searchHref(q.trim()), q.trim());
        else go("/search");
      }}
    >
      <label htmlFor={`${listId}-input`} className="sr-only">
        {t("web.search.label")}
      </label>
      <input
        ref={inputRef}
        id={`${listId}-input`}
        name="q"
        type="search"
        value={q}
        autoComplete="off"
        enterKeyHint="search"
        placeholder={t("search.placeholder")}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => {
          setOpen(true);
          if (recent === null) void loadSearches(signedIn).then(setRecent);
          void loadPopular().then(setPopular);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((a) => Math.min(a + 1, options.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, -1));
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
        className={cn(
          "h-11 w-full rounded-sm border bg-surface pl-4 text-body text-ink placeholder:text-ink-3 [&::-webkit-search-cancel-button]:hidden",
          q ? "pr-24" : "pr-14",
          onDark ? "border-transparent" : "border-control hover:border-ink",
        )}
      />
      <button
        type="submit"
        aria-label={t("nav.search")}
        className={cn(
          "absolute inset-y-0 right-0 inline-flex w-12 items-center justify-center rounded-r-sm transition-colors",
          onDark ? "text-navy hover:bg-sunken" : "bg-navy text-white hover:bg-navy-pressed",
        )}
      >
        <MagnifyingGlass size={18} weight="bold" aria-hidden />
      </button>
      {q ? (
        <button
          type="button"
          aria-label={t("search.clear")}
          onClick={() => {
            setQ("");
            inputRef.current?.focus();
          }}
          className="absolute top-1/2 right-13 inline-flex size-9 -translate-y-1/2 items-center justify-center rounded-xs text-ink-3 hover:bg-sunken hover:text-ink"
        >
          <X size={16} aria-hidden />
        </button>
      ) : null}
      <div
        id={listId}
        role="listbox"
        aria-label={showingRecent ? t("web.search.recentAndPopular") : t("web.search.suggestions")}
        hidden={!showList}
        className="absolute inset-x-0 top-full z-50 mt-1 overflow-hidden rounded-md border border-line bg-surface py-1 shadow-e2"
      >
        {showingRecent && (recent ?? []).length > 0 ? (
          <div role="presentation" className="flex items-center justify-between px-3 pt-1 pb-1.5">
            <span className="text-caption font-semibold text-ink-2">{t("web.search.recent")}</span>
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => {
                e.preventDefault();
                setRecent([]);
                void clearSearches(signedIn);
              }}
              className="inline-flex h-8 items-center rounded-xs px-2 text-caption font-medium text-navy hover:bg-navy-subtle"
            >
              {t("web.search.clear")}
            </button>
          </div>
        ) : null}
        {options.map((o, i) => (
          <Fragment key={`${o.kind}-${o.href}`}>
            {o.kind === "Popular" && options[i - 1]?.kind !== "Popular" ? (
              <div
                role="presentation"
                className={cn(
                  "px-3 pt-2 pb-1.5 text-caption font-semibold text-ink-2",
                  i > 0 && "mt-1 border-t border-line",
                )}
              >
                {t("web.search.popular")}
              </div>
            ) : null}
            <div
              id={`${listId}-${i}`}
              role="option"
              tabIndex={-1}
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                go(o.href, o.kind === "Recent" || o.kind === "Popular" ? o.label : undefined);
              }}
              onMouseEnter={() => setActive(i)}
              className={cn(
                "flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-body-sm text-ink",
                i === active && "bg-sunken",
              )}
            >
              {o.kind === "Recent" || o.kind === "Popular" ? (
                <span className="flex min-w-0 items-center gap-2.5">
                  {o.kind === "Recent" ? (
                    <ClockCounterClockwise size={16} aria-hidden className="shrink-0 text-ink-3" />
                  ) : (
                    <TrendUp size={16} aria-hidden className="shrink-0 text-ink-3" />
                  )}
                  <span className="truncate">{o.label}</span>
                </span>
              ) : (
                <>
                  <span className="truncate">{o.label}</span>
                  <span className="shrink-0 text-caption text-ink-3">
                    {t(`web.search.kind.${o.kind}`)}
                  </span>
                </>
              )}
            </div>
          </Fragment>
        ))}
      </div>
    </form>
  );
}
