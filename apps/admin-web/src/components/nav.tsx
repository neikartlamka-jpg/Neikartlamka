"use client";

/**
 * The admin menu: 8 main sections (phase2plan.md 2.1) from lib/routes.ts, each opening to its pages.
 * Desktop: a navy rail on the left. Below lg: the same menu in a drawer (MobileNav).
 * Sections remember whether they are open (cookie `tb-nav`, read by the layout so the first paint is right);
 * the section of the current page is always opened when you arrive on it. Pages the staff member can't use
 * are left out.
 */
import { useBackdropClose } from "@/lib/dialog";
import { ta } from "@toumun/i18n/admin";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CaretDown, List, X } from "@phosphor-icons/react";
import { cn, SelvedgeStripe } from "@toumun/ui-web";
import { RouteIcon } from "@/components/route-icon";
import { useStaff } from "@/components/staff";
import { BASE_PATH, withBase } from "@/lib/base-path";
import {
  activeNavId,
  routeTitle,
  sectionTitle,
  visibleSections,
  type CountKey,
  type SectionId,
} from "@/lib/routes";

export type NavCounts = Partial<Record<CountKey, number>>;

export const NAV_COOKIE = "tb-nav";

function saveOpen(open: Set<SectionId>) {
  document.cookie = `${NAV_COOKIE}=${[...open].join(".")}; path=${BASE_PATH || "/"}; max-age=31536000; samesite=lax`;
}

const badge = (n: number) => (n > 99 ? "99+" : String(n));

function NavList({
  counts,
  initialOpen,
  onNavigate,
  large,
}: {
  counts: NavCounts;
  initialOpen: SectionId[];
  onNavigate?: () => void;
  large?: boolean;
}) {
  const path = usePathname();
  const staff = useStaff();
  const sections = visibleSections(staff);
  const activeId = activeNavId(path);
  const activeSection = sections.find((s) => s.routes.some((r) => r.id === activeId))?.id;
  const [open, setOpen] = useState(() => {
    const s = new Set(initialOpen);
    if (activeSection) s.add(activeSection);
    return s;
  });
  // Arriving in another section opens it (and remembers that).
  const [seen, setSeen] = useState(activeSection);
  if (activeSection !== seen) {
    setSeen(activeSection);
    if (activeSection && !open.has(activeSection)) {
      const next = new Set(open).add(activeSection);
      setOpen(next);
    }
  }
  useEffect(() => saveOpen(open), [open]);

  const toggle = (id: SectionId) =>
    setOpen((o) => {
      const next = new Set(o);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const row = large ? "h-11" : "h-10";
  return (
    <nav aria-label={ta("admin.shell.menu")}>
      <ul className="flex flex-col gap-0.5">
        {sections.map((s) => {
          const single = s.routes.length === 1 && s.id === "dashboard";
          const isOpen = open.has(s.id);
          const here = s.id === activeSection;
          const total = s.routes.reduce((a, r) => a + (r.count ? (counts[r.count] ?? 0) : 0), 0);
          if (single) {
            const r = s.routes[0]!;
            const current = activeId === r.id;
            return (
              <li key={s.id} className="mb-1">
                <Link
                  href={r.href}
                  onClick={onNavigate}
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "relative flex items-center gap-3 rounded-sm px-3 text-body-sm font-medium transition-colors",
                    row,
                    current
                      ? "bg-white/12 text-white"
                      : "text-rail-ink hover:bg-white/6 hover:text-white",
                  )}
                >
                  <RouteIcon
                    name={s.icon}
                    weight={current ? "fill" : "regular"}
                    className="shrink-0"
                  />
                  <span className="flex-1 truncate">{sectionTitle(s.id)}</span>
                </Link>
              </li>
            );
          }
          const panel = `nav-${s.id}${large ? "-m" : ""}`;
          return (
            <li key={s.id}>
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={panel}
                onClick={() => toggle(s.id)}
                className={cn(
                  "group flex w-full items-center gap-3 rounded-sm px-3 text-left text-body-sm font-medium transition-colors",
                  row,
                  here ? "text-white" : "text-rail-ink hover:bg-white/6 hover:text-white",
                )}
              >
                <RouteIcon name={s.icon} weight={here ? "fill" : "regular"} className="shrink-0" />
                <span className="flex-1 truncate">{sectionTitle(s.id)}</span>
                {!isOpen && total > 0 ? (
                  <span
                    className="num text-rail inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-white px-1.5 text-micro font-semibold"
                    aria-label={ta("admin.shell.waitingInSection", {
                      count: total,
                      section: sectionTitle(s.id),
                    })}
                  >
                    {badge(total)}
                  </span>
                ) : null}
                <CaretDown
                  size={12}
                  weight="bold"
                  aria-hidden
                  className={cn(
                    "text-rail-muted shrink-0 transition-transform duration-200 ease-out-strong",
                    isOpen ? "rotate-0" : "-rotate-90",
                  )}
                />
              </button>
              <div
                id={panel}
                inert={!isOpen}
                className={cn(
                  "grid transition-[grid-template-rows] duration-200 ease-out-strong",
                  isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
                )}
              >
                <div className="min-h-0 overflow-hidden">
                  <ul className="flex flex-col gap-px pt-0.5 pb-1.5">
                    {s.routes.map((r) => {
                      const current = activeId === r.id;
                      const n = r.count ? (counts[r.count] ?? 0) : 0;
                      return (
                        <li key={r.id}>
                          <Link
                            href={r.href}
                            onClick={onNavigate}
                            aria-current={current ? "page" : undefined}
                            className={cn(
                              "relative ml-[1.375rem] flex items-center gap-2 rounded-sm border-l border-white/12 pr-2 pl-[1.125rem] text-body-sm transition-colors",
                              large ? "h-11" : "h-9",
                              current
                                ? "bg-white/12 font-medium text-white"
                                : "text-rail-ink hover:bg-white/6 hover:text-white",
                            )}
                          >
                            {current ? (
                              <span
                                aria-hidden="true"
                                className="absolute top-1.5 bottom-1.5 -left-px w-[2px] rounded-full bg-white"
                              />
                            ) : null}
                            <span className="flex-1 truncate">{routeTitle(r.id)}</span>
                            {n > 0 ? (
                              <span
                                className="num text-rail inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-white px-1.5 text-micro font-semibold"
                                aria-label={ta("admin.nav.waiting", { count: n })}
                              >
                                {badge(n)}
                              </span>
                            ) : null}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** The NEIKart logo (transparent cut-out, public/brand/logo-192.webp) with the admin tag. */
export function Brand({ onDark = true }: { onDark?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      {/* eslint-disable-next-line @next/next/no-img-element -- a fixed 530×192 brand file, no resizing needed */}
      <img src={withBase("/brand/logo-192.webp")} alt="NEIKart" width={530} height={192} className="h-7 w-auto shrink-0" />{" "}
      <span
        className={cn(
          "rounded-xs px-1.5 py-0.5 text-micro font-semibold",
          onDark ? "text-rail-ink bg-white/12" : "bg-navy-subtle text-navy",
        )}
      >
        Admin
      </span>
    </span>
  );
}

export function Sidebar({ counts, initialOpen }: { counts: NavCounts; initialOpen: SectionId[] }) {
  return (
    <aside className="bg-rail sticky top-0 hidden h-dvh w-72 shrink-0 flex-col lg:flex">
      <SelvedgeStripe height={3} />
      <div className="flex h-14 shrink-0 items-center px-6">
        <Link href="/" className="rounded-xs" aria-label={ta("admin.nav.brandHome")}>
          <Brand />
        </Link>
      </div>
      <div className="scrollbar-thin-rail flex-1 overflow-y-auto overscroll-contain px-3 pt-2 pb-6">
        <NavList counts={counts} initialOpen={initialOpen} />
      </div>
    </aside>
  );
}

/** Phones and tablets: the same menu in a drawer. */
export function MobileNav({
  counts,
  initialOpen,
}: {
  counts: NavCounts;
  initialOpen: SectionId[];
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useBackdropClose(ref);
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    ref.current?.close();
  }, [path]);
  const total = Object.values(counts).reduce<number>((a, b) => a + (b ?? 0), 0);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          ref.current?.showModal();
          setOpen(true);
        }}
        className="relative inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-ink hover:bg-sunken lg:hidden"
        aria-label={ta("admin.nav.openMenu")}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <List size={22} aria-hidden />
        {total > 0 ? (
          <span
            aria-hidden="true"
            className="absolute top-2.5 right-2.5 size-2 rounded-full bg-danger ring-2 ring-surface"
          />
        ) : null}
      </button>
      <dialog
        ref={ref}
        onClose={() => setOpen(false)}
        className="bg-rail m-0 h-dvh max-h-dvh w-[min(20rem,88vw)] max-w-none p-0"
        data-sheet="left"
        aria-label={ta("admin.nav.menu")}
      >
        <div className="flex h-full flex-col">
          <div className="flex h-14 shrink-0 items-center justify-between px-6">
            <Brand />
            <button
              type="button"
              onClick={() => ref.current?.close()}
              className="text-rail-ink -mr-2 inline-flex size-11 items-center justify-center rounded-sm hover:bg-white/10"
              aria-label={ta("admin.nav.closeMenu")}
            >
              <X size={20} aria-hidden />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto overscroll-contain px-3 pb-6">
            {open ? (
              <NavList
                counts={counts}
                initialOpen={initialOpen}
                large
                onNavigate={() => ref.current?.close()}
              />
            ) : null}
          </div>
        </div>
      </dialog>
    </>
  );
}
