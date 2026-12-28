"use client";

import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, useState } from "react";
import { MagnifyingGlass } from "@phosphor-icons/react";
import type { StockVariantOption } from "@toumun/contracts";
import { cn } from "@toumun/ui-web";
import { Thumb } from "@/components/ui";
import { clientApi } from "@/lib/client-api";

/**
 * Search own-store items (admin.inventory.variantOptions) and pick one. An ARIA 1.2 combobox: type, move with the
 * arrow keys, Enter to choose, Esc to close. Items already on the form show as "Already added".
 */
export function VariantPicker({
  onPick,
  taken = [],
  label = ta("admin.inventory.picker.label"),
  placeLabel,
}: {
  onPick: (v: StockVariantOption) => void;
  taken?: string[];
  label?: string;
  /** Shows "N at <place>" from byLocation instead of the total on hand. */
  placeLabel?: { id: string; name: string };
}) {
  const id = useId();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<StockVariantOption[]>([]);
  const [active, setActive] = useState(0);
  const seq = useRef(0);
  const box = useRef<HTMLDivElement>(null);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  /** Debounced search, started from typing (not an effect), with a sequence guard against slow answers. */
  function search(text: string) {
    setQ(text);
    setOpen(true);
    if (timer.current) clearTimeout(timer.current);
    const term = text.trim();
    const mine = ++seq.current;
    if (term.length < 2) {
      setItems([]);
      setBusy(false);
      return;
    }
    setBusy(true);
    timer.current = setTimeout(async () => {
      try {
        const r = await clientApi.admin.inventory.variantOptions({ q: term });
        if (mine === seq.current) {
          setItems(r);
          setActive(0);
        }
      } catch {
        if (mine === seq.current) setItems([]);
      } finally {
        if (mine === seq.current) setBusy(false);
      }
    }, 220);
  }

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const pick = (v: StockVariantOption | undefined) => {
    if (!v || taken.includes(v.variantId)) return;
    onPick(v);
    seq.current++;
    setQ("");
    setItems([]);
    setOpen(false);
  };
  const showList = open && q.trim().length >= 2;
  const status = busy
    ? ta("admin.inventory.picker.searching")
    : showList
      ? items.length
        ? ta("admin.inventory.picker.results", { count: items.length })
        : ta("admin.inventory.picker.none", { q: q.trim() })
      : "";

  return (
    <div ref={box} className="relative">
      <label htmlFor={`${id}-in`} className="text-body-sm font-medium text-ink">
        {label}
      </label>
      <div className="relative mt-1.5">
        <MagnifyingGlass
          size={18}
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3"
        />
        <input
          id={`${id}-in`}
          role="combobox"
          aria-expanded={showList}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-describedby={`${id}-hint`}
          aria-activedescendant={showList && items[active] ? `${id}-o-${active}` : undefined}
          autoComplete="off"
          value={q}
          placeholder={ta("admin.inventory.picker.placeholder")}
          onChange={(e) => search(e.target.value)}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.min(a + 1, Math.max(items.length - 1, 0)));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter") {
              if (showList && items[active]) {
                e.preventDefault();
                pick(items[active]);
              } else if (showList) e.preventDefault();
            } else if (e.key === "Escape" && showList) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            }
          }}
          className="h-11 w-full rounded-sm border border-control bg-surface pr-3 pl-10 text-body text-ink placeholder:text-ink-3 hover:border-ink"
        />
        {showList ? (
          <div
            id={`${id}-list`}
            role="listbox"
            aria-label={label}
            className="absolute inset-x-0 top-full z-20 mt-1 max-h-80 overflow-y-auto overscroll-contain rounded-md border border-line bg-surface py-1 shadow-e2"
          >
            {busy && items.length === 0 ? (
              <p className="px-3 py-3 text-body-sm text-ink-3">
                {ta("admin.inventory.picker.searching")}
              </p>
            ) : items.length === 0 ? (
              <p className="px-3 py-3 text-body-sm text-ink-3">
                {ta("admin.inventory.picker.none", { q: q.trim() })}
              </p>
            ) : (
              items.map((v, i) => {
                const done = taken.includes(v.variantId);
                const here = placeLabel
                  ? (v.byLocation.find((l) => l.locationId === placeLabel.id)?.onHand ?? 0)
                  : null;
                return (
                  // Options aren't focusable: the input keeps focus and drives them (aria-activedescendant).
                  // eslint-disable-next-line jsx-a11y/click-events-have-key-events
                  <div
                    key={v.variantId}
                    id={`${id}-o-${i}`}
                    role="option"
                    aria-selected={i === active}
                    aria-disabled={done || undefined}
                    tabIndex={-1}
                    onMouseEnter={() => setActive(i)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(v)}
                    className={cn(
                      "flex min-h-14 cursor-pointer items-center gap-3 px-3 py-2",
                      i === active && "bg-navy-subtle",
                      done && "cursor-not-allowed opacity-60",
                    )}
                  >
                    <Thumb imageKey={v.imageKey} size={40} />
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-1 text-body-sm font-medium text-ink">
                        {v.title}
                      </span>
                      <span className="block truncate text-caption text-ink-3">
                        {v.variantLabel} · {v.sku}
                      </span>
                    </span>
                    <span className="num shrink-0 text-right text-caption text-ink-2">
                      {done
                        ? ta("admin.inventory.picker.added")
                        : placeLabel
                          ? ta("admin.inventory.common.atPlace", {
                              count: here ?? 0,
                              place: placeLabel.name,
                            })
                          : ta("admin.inventory.picker.onHand", { count: v.onHand })}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        ) : null}
      </div>
      <p id={`${id}-hint`} className="mt-1 text-caption text-ink-3">
        {ta("admin.inventory.picker.hint")}
      </p>
      <p className="sr-only" role="status" aria-live="polite">
        {status}
      </p>
    </div>
  );
}
