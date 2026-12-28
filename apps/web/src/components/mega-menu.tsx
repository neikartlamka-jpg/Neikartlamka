"use client";

import Link from "@/components/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { CaretDown, CaretRight } from "@/components/icons";
import type { CategoryNode } from "@toumun/contracts";
import { cn } from "@toumun/ui-web";
import { useT } from "@toumun/i18n/react";
import { useHoverIntent } from "./hover-intent";

/**
 * "More" categories panel, opened from the end of the aisle bar: departments on the left, the hovered/focused department's aisles on the right.
 * A disclosure button (click, Enter, Space); Esc and outside clicks close it; route changes close it.
 */
export function MegaMenu({ tree, children }: { tree: CategoryNode[]; children: React.ReactNode }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const path = usePathname();
  const [seenPath, setSeenPath] = useState(path);
  if (path !== seenPath) {
    setSeenPath(path);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: PointerEvent) =>
      root.current && !root.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  const dept = tree[active];
  const hover = useHoverIntent(setOpen);

  return (
    <div ref={root} className="shrink-0" {...hover}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "inline-flex h-9 items-center gap-1.5 rounded-sm px-2.5 text-body-sm font-medium transition-colors",
          open ? "bg-sunken text-ink" : "text-ink-2 hover:bg-sunken hover:text-ink",
        )}
      >
        {children}
        <CaretDown
          size={12}
          weight="bold"
          aria-hidden
          className={cn("transition-transform duration-150 motion-reduce:transition-none", open && "rotate-180")}
        />
      </button>
      <div
        id={id}
        data-open={open}
        className="pop absolute inset-x-4 top-[calc(100%-0.125rem)] z-50 overflow-hidden rounded-md border border-line bg-surface shadow-e2 md:inset-x-6 xl:inset-x-8"
      >
        <div className="grid grid-cols-[15rem_1fr]">
          <ul className="border-r border-line bg-canvas py-2">
            {tree.map((c, i) => (
              <li key={c.id}>
                <Link
                  href={c.href}
                  onMouseEnter={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  className={cn(
                    "flex h-10 items-center justify-between gap-2 px-4 text-body-sm",
                    i === active
                      ? "bg-surface font-semibold text-ink"
                      : "text-ink-2 hover:text-ink",
                  )}
                >
                  {c.name}
                  <CaretRight size={12} aria-hidden className="text-ink-3" />
                </Link>
              </li>
            ))}
          </ul>
          {dept ? (
            <div className="flex min-h-80 flex-col p-5">
              <div className="flex items-center justify-between gap-4">
                <p className="text-h3 font-semibold text-ink">{dept.name}</p>
                <Link
                  href={dept.href}
                  className="text-body-sm font-medium text-navy hover:underline"
                >
                  {t("web.header.shopAll", { category: dept.name.toLowerCase() })}
                </Link>
              </div>
              {dept.children.length > 0 ? (
                <ul className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1 xl:grid-cols-3">
                  {dept.children.map((c) => (
                    <li key={c.id}>
                      <Link
                        href={c.href}
                        className="flex min-h-10 items-center rounded-xs text-body-sm text-ink-2 hover:text-ink hover:underline"
                      >
                        {c.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 text-body-sm text-ink-2">
                  {t("web.header.browseAll", { category: dept.name.toLowerCase() })}
                </p>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
