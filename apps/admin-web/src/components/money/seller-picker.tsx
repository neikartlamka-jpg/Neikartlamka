"use client";

import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, useState } from "react";
import { MagnifyingGlass, X } from "@phosphor-icons/react";
import { cn } from "@toumun/ui-web";
import { clientApi } from "@/lib/client-api";

export interface SellerOption {
  id: string;
  name: string;
  status: string;
}

/**
 * Pick a shop (admin.money.sellerOptions). An ARIA 1.2 combobox: type, arrow keys, Enter to choose, Esc to close.
 * Once chosen it shows the shop with a "Change shop" button.
 */
export function SellerPicker({
  value,
  onChange,
  error,
}: {
  value: SellerOption | null;
  onChange: (v: SellerOption | null) => void;
  error?: string | null;
}) {
  const id = useId();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<SellerOption[]>([]);
  const [active, setActive] = useState(0);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  function search(text: string) {
    setQ(text);
    setOpen(true);
    if (timer.current) clearTimeout(timer.current);
    const mine = ++seq.current;
    setBusy(true);
    timer.current = setTimeout(async () => {
      try {
        const r = await clientApi.admin.money.sellerOptions({ q: text.trim() || undefined });
        if (mine === seq.current) {
          setItems(r);
          setActive(0);
        }
      } catch {
        if (mine === seq.current) setItems([]);
      } finally {
        if (mine === seq.current) setBusy(false);
      }
    }, 200);
  }

  const pick = (v: SellerOption | undefined) => {
    if (!v) return;
    onChange(v);
    seq.current++;
    setQ("");
    setItems([]);
    setOpen(false);
  };

  if (value)
    return (
      <div className="flex flex-col gap-1.5">
        <span className="text-body-sm font-medium text-ink">
          {ta("admin.money.common.sellerPick")}
        </span>
        <div className="flex min-h-11 items-center justify-between gap-2 rounded-sm border border-line bg-sunken/50 px-3 py-1.5">
          <span className="min-w-0 truncate text-body font-medium text-ink">{value.name}</span>
          <button
            type="button"
            onClick={() => onChange(null)}
            className="-mr-2 inline-flex min-h-11 shrink-0 items-center gap-1 rounded-sm px-2 text-body-sm text-navy hover:bg-sunken"
          >
            <X size={14} aria-hidden />
            {ta("admin.money.common.sellerPickChange")}
          </button>
        </div>
      </div>
    );

  const showList = open;
  return (
    <div ref={box} className="relative flex flex-col gap-1.5">
      <label htmlFor={`${id}-in`} className="text-body-sm font-medium text-ink">
        {ta("admin.money.common.sellerPick")}
      </label>
      <div className="relative">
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
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-err` : undefined}
          aria-activedescendant={showList && items[active] ? `${id}-o-${active}` : undefined}
          autoComplete="off"
          value={q}
          placeholder={ta("admin.money.common.sellerPickPlaceholder")}
          onChange={(e) => search(e.target.value)}
          onFocus={() => {
            if (!open && items.length === 0) search(q);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.min(a + 1, Math.max(items.length - 1, 0)));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (showList && items[active]) pick(items[active]);
            } else if (e.key === "Escape" && showList) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            }
          }}
          className="h-11 w-full rounded-sm border border-control bg-surface pr-3 pl-10 text-body text-ink placeholder:text-ink-3 hover:border-ink aria-invalid:border-danger"
        />
        {showList ? (
          <div
            id={`${id}-list`}
            role="listbox"
            aria-label={ta("admin.money.common.sellerPick")}
            className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-y-auto overscroll-contain rounded-md border border-line bg-surface py-1 shadow-e2"
          >
            {busy && items.length === 0 ? (
              <p className="px-3 py-3 text-body-sm text-ink-3">
                {ta("admin.money.common.sellerPickLoading")}
              </p>
            ) : items.length === 0 ? (
              <p className="px-3 py-3 text-body-sm text-ink-3">
                {ta("admin.money.common.sellerPickEmpty", { q: q.trim() })}
              </p>
            ) : (
              items.map((v, i) => (
                // The input keeps focus and drives the options (aria-activedescendant).
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events
                <div
                  key={v.id}
                  id={`${id}-o-${i}`}
                  role="option"
                  aria-selected={i === active}
                  tabIndex={-1}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(v)}
                  className={cn(
                    "flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3 py-2 text-body-sm",
                    i === active && "bg-navy-subtle",
                  )}
                >
                  <span className="min-w-0 truncate font-medium text-ink">{v.name}</span>
                  {v.status !== "active" ? (
                    <span className="shrink-0 text-caption text-warning">
                      {ta("admin.money.blocker.suspended")}
                    </span>
                  ) : null}
                </div>
              ))
            )}
          </div>
        ) : null}
      </div>
      {error ? (
        <p id={`${id}-err`} className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
