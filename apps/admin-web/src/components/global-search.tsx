"use client";

/**
 * Top-bar search on every page (phase2plan.md 2: "Global search covers orders, products, sellers and customers").
 * A combobox: type 2+ letters, results drop down grouped by kind; ↑/↓ to move, Enter to open, Esc to close.
 * "/" focuses it from anywhere. Below md it is a search button that opens the command palette instead.
 */
import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CircleNotch,
  MagnifyingGlass,
  Package,
  Receipt,
  Storefront,
  User,
  type Icon,
} from "@phosphor-icons/react";
import { cn } from "@toumun/ui-web";
import { clientApi } from "@/lib/client-api";
import { core, searchHref, type GlobalSearchResult } from "@/lib/admin-core";
import { money } from "@/lib/format";
import { groupRows } from "@/lib/dialog";
import { openPalette } from "@/lib/palette";

export interface Hit {
  key: string;
  group: string;
  icon: Icon;
  title: string;
  subtitle: string;
  href: string;
}

/** Flattens a grouped search result into list rows, in a steady order. */
export function hitsOf(r: GlobalSearchResult): Hit[] {
  return [
    ...r.orders.map((o) => ({
      key: `o-${o.id}`,
      group: ta("admin.search.group.orders"),
      icon: Receipt,
      title: o.orderNo,
      subtitle: ta("admin.search.orderLine", {
        customer: o.customerName,
        total: money(o.totalPaise),
      }),
      href: searchHref.order(o.id),
    })),
    ...r.products.map((p) => ({
      key: `p-${p.id}`,
      group: ta("admin.search.group.products"),
      icon: Package,
      title: p.title,
      subtitle: p.shopName,
      href: searchHref.product(p.id),
    })),
    ...r.sellers.map((s) => ({
      key: `s-${s.id}`,
      group: ta("admin.search.group.sellers"),
      icon: Storefront,
      title: s.name,
      subtitle: s.status.replace(/_/g, " "),
      href: searchHref.seller(s.id),
    })),
    ...r.customers.map((c) => ({
      key: `c-${c.id}`,
      group: ta("admin.search.group.customers"),
      icon: User,
      title: c.name,
      subtitle: c.phoneMasked ?? "",
      href: searchHref.customer(c.id),
    })),
  ];
}

/** Debounced live search. `state` is idle until 2 letters are typed. */
export function useGlobalSearch(q: string) {
  const [result, setResult] = useState<{ q: string; hits: Hit[]; failed: boolean } | null>(null);
  const term = q.trim();
  useEffect(() => {
    if (term.length < 2) return;
    let live = true;
    const t = window.setTimeout(async () => {
      try {
        const r = await core(clientApi).globalSearch({ q: term });
        if (live) setResult({ q: term, hits: hitsOf(r), failed: false });
      } catch {
        if (live) setResult({ q: term, hits: [], failed: true });
      }
    }, 180);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [term]);
  const ready = term.length >= 2 && result?.q === term;
  return {
    term,
    hits: ready ? result.hits : [],
    failed: ready ? result.failed : false,
    loading: term.length >= 2 && !ready,
  };
}

export function GlobalSearch() {
  const router = useRouter();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const { term, hits, failed, loading } = useGlobalSearch(q);
  const [lastTerm, setLastTerm] = useState(term);
  if (term !== lastTerm) {
    setLastTerm(term);
    setActive(0);
  }

  // "/" focuses the search from anywhere (not while typing in a field).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
      if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const el = input.current;
        if (el && el.offsetParent !== null) {
          e.preventDefault();
          el.focus();
          el.select();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (h: Hit | undefined) => {
    if (!h) return;
    setOpen(false);
    setQ("");
    input.current?.blur();
    router.push(h.href);
  };

  const show = open && term.length >= 2;
  return (
    <>
      <div ref={box} className="max-w-xl relative hidden w-full md:block">
        <label htmlFor={`${id}-q`} className="sr-only">
          {ta("admin.search.label")}
        </label>
        {loading ? (
          <CircleNotch
            size={16}
            aria-hidden
            className="animate-spin pointer-events-none absolute top-1/2 left-3 -mt-2 text-ink-3"
          />
        ) : (
          <MagnifyingGlass
            size={16}
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 -mt-2 text-ink-3"
          />
        )}
        <input
          ref={input}
          id={`${id}-q`}
          type="search"
          role="combobox"
          aria-expanded={show}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={show && hits[active] ? `${id}-${hits[active].key}` : undefined}
          aria-keyshortcuts="/"
          autoComplete="off"
          spellCheck={false}
          value={q}
          placeholder={ta("admin.search.placeholder")}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={(e) => {
            if (!box.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.min(hits.length - 1, a + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              go(hits[active]);
            } else if (e.key === "Escape") {
              if (open && q) {
                e.preventDefault();
                setOpen(false);
              } else input.current?.blur();
            }
          }}
          className="h-10 w-full rounded-sm border border-line bg-canvas pr-14 pl-9 text-body-sm text-ink transition-colors placeholder:text-ink-3 hover:border-control focus:border-navy focus:bg-surface [&::-webkit-search-cancel-button]:hidden"
        />
        <kbd className="pointer-events-none absolute top-1/2 right-2 inline-flex h-6 -translate-y-1/2 items-center rounded-xs border border-line bg-surface px-1.5 font-sans text-micro text-ink-3">
          /
        </kbd>
        <div
          className={cn(
            "popover-motion absolute inset-x-0 top-full z-40 mt-1.5 overflow-hidden rounded-md border border-line bg-surface shadow-e2",
            !show && "hidden",
          )}
        >
          <div
            id={`${id}-list`}
            role="listbox"
            aria-label={ta("admin.search.results")}
            className="max-h-[min(60vh,26rem)] overflow-y-auto overscroll-contain p-1.5"
          >
            {groupRows(hits).map((g) => (
              <div key={g.group} role="group" aria-labelledby={`${id}-g-${g.items[0]?.index}`}>
                <div
                  id={`${id}-g-${g.items[0]?.index}`}
                  role="presentation"
                  className="px-2.5 pt-2 pb-1 text-caption font-medium text-ink-3"
                >
                  {g.group}
                </div>
                {g.items.map(({ row: h, index: i }) => (
                  // Options aren't focusable: the input keeps focus and drives them (aria-activedescendant).
                  // eslint-disable-next-line jsx-a11y/click-events-have-key-events
                  <div
                    key={h.key}
                    id={`${id}-${h.key}`}
                    role="option"
                    aria-selected={i === active}
                    tabIndex={-1}
                    onPointerMove={() => setActive(i)}
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => go(h)}
                    className={cn(
                      "flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-2.5 py-1.5",
                      i === active && "bg-navy-subtle",
                    )}
                  >
                    <h.icon
                      size={18}
                      aria-hidden
                      className={i === active ? "text-navy" : "text-ink-3"}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body-sm font-medium text-ink">
                        {h.title}
                      </span>
                      <span className="block truncate text-caption text-ink-3">{h.subtitle}</span>
                    </span>
                    {i === active ? (
                      <ArrowRight size={14} aria-hidden className="text-navy" />
                    ) : null}
                  </div>
                ))}
              </div>
            ))}
          </div>
          {!loading && hits.length === 0 ? (
            <p role="status" className="px-4 py-6 text-center text-body-sm text-ink-2">
              {failed ? ta("admin.search.failed") : ta("admin.search.none", { q: term })}
            </p>
          ) : null}
          <button
            type="button"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              setOpen(false);
              openPalette(q);
            }}
            className="bg-head flex h-10 w-full items-center justify-between border-t border-line px-4 text-caption text-ink-2 hover:text-ink"
          >
            {ta("admin.search.openPalette")}
            <kbd className="font-sans">Ctrl K</kbd>
          </button>
        </div>
      </div>
      <button
        type="button"
        onClick={() => openPalette()}
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-ink hover:bg-sunken md:hidden"
        aria-label={ta("admin.search.label")}
        aria-haspopup="dialog"
      >
        <MagnifyingGlass size={20} aria-hidden />
      </button>
    </>
  );
}
