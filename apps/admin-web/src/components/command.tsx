"use client";

/**
 * Command palette: ⌘K / Ctrl K from anywhere (or `openPalette()` from code). Jump to any page in the route map,
 * run a quick action, or open a live search result. Combobox + listbox, fully keyboard driven:
 * ↑/↓ (or Ctrl N / Ctrl P) to move, Enter to open, Esc to close. Only pages and actions the staff member can
 * use are listed.
 */
import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, CircleNotch, Lightning, MagnifyingGlass } from "@phosphor-icons/react";
import { cn } from "@toumun/ui-web";
import { RouteIcon } from "@/components/route-icon";
import { useStaff } from "@/components/staff";
import { groupRows, useBackdropClose } from "@/lib/dialog";
import { PALETTE_EVENT } from "@/lib/palette";
import { rich } from "@/lib/rich";
import {
  quickActionTitle,
  quickActionsFor,
  routeDescription,
  routeTitle,
  sectionTitle,
  SECTIONS,
  can,
  type RouteIcon as IconName,
} from "@/lib/routes";
import { useGlobalSearch, type Hit } from "./global-search";

export { openPalette } from "@/lib/palette";

type Entry = {
  key: string;
  group: string;
  title: string;
  subtitle?: string;
  href: string;
  icon: { kind: "route"; name: IconName } | { kind: "action" } | { kind: "hit"; hit: Hit };
  words: string;
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N} ]/gu, " ");

/** Every word typed must start a word in the entry (so "pay" finds "Payouts", "co ca" finds "COD cash"). */
function matches(words: string, term: string) {
  const hay = ` ${norm(words)}`;
  return norm(term)
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(` ${w}`));
}

export function CommandPalette() {
  const router = useRouter();
  const staff = useStaff();
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const { term, hits, loading } = useGlobalSearch(q);
  useBackdropClose(ref);

  const open = (text = "") => {
    setQ(text);
    setActive(0);
    if (!ref.current?.open) ref.current?.showModal();
    requestAnimationFrame(() => input.current?.focus());
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey) && !e.altKey) {
        e.preventDefault();
        if (ref.current?.open) ref.current.close();
        else open();
      }
    };
    const onOpen = (e: Event) => open((e as CustomEvent<string>).detail ?? "");
    window.addEventListener("keydown", onKey);
    window.addEventListener(PALETTE_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(PALETTE_EVENT, onOpen);
    };
  }, []);

  const base = useMemo<Entry[]>(() => {
    const actions: Entry[] = quickActionsFor(staff).map((a) => ({
      key: `a-${a.id}`,
      group: ta("admin.palette.actions"),
      title: quickActionTitle(a.id),
      href: a.href,
      icon: { kind: "action" },
      words: `${quickActionTitle(a.id)} ${a.keywords ?? ""}`,
    }));
    const pages: Entry[] = SECTIONS.flatMap((s) =>
      s.routes
        .filter((r) => can(staff, r.perm))
        .map((r) => ({
          key: `r-${r.id}`,
          group: ta("admin.palette.pages"),
          title: routeTitle(r.id),
          subtitle:
            s.id === "dashboard"
              ? routeDescription(r.id)
              : ta("admin.palette.inSection", { section: sectionTitle(s.id) }),
          href: r.href,
          icon: { kind: "route" as const, name: s.icon },
          words: `${routeTitle(r.id)} ${sectionTitle(s.id)} ${r.keywords ?? ""}`,
        })),
    );
    return [...actions, ...pages];
  }, [staff]);

  const entries = useMemo<Entry[]>(() => {
    const found: Entry[] = hits.map((h) => ({
      key: h.key,
      group: h.group,
      title: h.title,
      subtitle: h.subtitle,
      href: h.href,
      icon: { kind: "hit", hit: h },
      words: "",
    }));
    if (!term) return base;
    const local = base.filter((e) => matches(e.words, term));
    // Pages and actions that match first (they're instant), then records.
    return [...local.slice(0, 8), ...found];
  }, [base, hits, term]);

  const [lastLen, setLastLen] = useState(entries.length);
  if (entries.length !== lastLen) {
    setLastLen(entries.length);
    if (active >= entries.length) setActive(Math.max(0, entries.length - 1));
  }

  // Keep the active option in view.
  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const go = (e: Entry | undefined) => {
    if (!e) return;
    ref.current?.close();
    router.push(e.href);
  };

  const move = (by: number) =>
    setActive((a) => (entries.length ? (a + by + entries.length) % entries.length : 0));

  return (
    <dialog
      ref={ref}
      aria-label={ta("admin.palette.title")}
      className="max-w-xl mx-auto mt-[10vh] w-[calc(100%-1.5rem)] overflow-hidden rounded-md border border-line bg-surface p-0 text-ink shadow-e2 max-sm:mt-3"
    >
      <div className="flex items-center gap-3 border-b border-line px-4">
        {loading ? (
          <CircleNotch size={18} aria-hidden className="animate-spin shrink-0 text-ink-3" />
        ) : (
          <MagnifyingGlass size={18} aria-hidden className="shrink-0 text-ink-3" />
        )}
        <input
          ref={input}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) {
              e.preventDefault();
              move(1);
            } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) {
              e.preventDefault();
              move(-1);
            } else if (e.key === "Home" && e.ctrlKey) {
              e.preventDefault();
              setActive(0);
            } else if (e.key === "Enter") {
              e.preventDefault();
              go(entries[active]);
            }
          }}
          role="combobox"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={entries[active] ? `${id}-${entries[active].key}` : undefined}
          aria-label={ta("admin.palette.placeholder")}
          placeholder={ta("admin.palette.placeholder")}
          autoComplete="off"
          spellCheck={false}
          // Always focused while open, so a ring would say nothing: the caret shows where you are.
          style={{ outline: "none" }}
          className="h-14 min-w-0 flex-1 bg-transparent text-body placeholder:text-ink-3"
        />
        <kbd className="hidden h-6 items-center rounded-xs border border-line px-1.5 font-sans text-micro text-ink-3 sm:inline-flex">
          Esc
        </kbd>
      </div>
      <div
        ref={list}
        id={`${id}-list`}
        role="listbox"
        aria-label={ta("admin.command.results")}
        className="max-h-[min(62vh,30rem)] overflow-y-auto overscroll-contain p-2"
      >
        {groupRows(entries).map((g) => (
          <div key={g.group} role="group" aria-labelledby={`${id}-g-${g.items[0]?.index}`}>
            <div
              id={`${id}-g-${g.items[0]?.index}`}
              role="presentation"
              className="px-3 pt-2.5 pb-1 text-caption font-medium text-ink-3"
            >
              {g.group}
            </div>
            {g.items.map(({ row: e, index: i }) => {
              const on = i === active;
              return (
                // Options aren't focusable: the input keeps focus and drives them (aria-activedescendant).
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events
                <div
                  key={e.key}
                  id={`${id}-${e.key}`}
                  data-index={i}
                  role="option"
                  tabIndex={-1}
                  aria-selected={on}
                  onPointerMove={() => setActive(i)}
                  onClick={() => go(e)}
                  className={cn(
                    "flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-3 py-1.5",
                    on && "bg-navy-subtle",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "inline-flex size-7 shrink-0 items-center justify-center rounded-sm",
                      on ? "bg-surface text-navy" : "bg-sunken text-ink-2",
                    )}
                  >
                    {e.icon.kind === "route" ? (
                      <RouteIcon name={e.icon.name} size={16} />
                    ) : e.icon.kind === "action" ? (
                      <Lightning size={16} weight="fill" />
                    ) : (
                      <e.icon.hit.icon size={16} />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body-sm font-medium">{e.title}</span>
                    {e.subtitle ? (
                      <span className="block truncate text-caption text-ink-3">{e.subtitle}</span>
                    ) : null}
                  </span>
                  {on ? <ArrowRight size={14} aria-hidden className="shrink-0 text-navy" /> : null}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {entries.length === 0 ? (
        <p role="status" className="px-4 pt-2 pb-8 text-center text-body-sm text-ink-2">
          {loading ? ta("admin.command.searching") : ta("admin.palette.empty", { q: term })}
        </p>
      ) : null}
      <div className="bg-head hidden items-center gap-5 border-t border-line px-4 py-2 text-caption text-ink-3 sm:flex">
        <span>
          {rich(ta("admin.palette.hintSelect"), { keys: <kbd className="font-sans">↑ ↓</kbd> })}
        </span>
        <span>
          {rich(ta("admin.palette.hintOpen"), { keys: <kbd className="font-sans">Enter</kbd> })}
        </span>
        <span>
          {rich(ta("admin.palette.hintClose"), { keys: <kbd className="font-sans">Esc</kbd> })}
        </span>
      </div>
    </dialog>
  );
}
