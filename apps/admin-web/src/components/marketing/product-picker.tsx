"use client";

import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, useState } from "react";
import { Check, MagnifyingGlass, Plus, X } from "@phosphor-icons/react";
import type { PickedProduct } from "@toumun/contracts";
import { cn, inputClass, Spinner } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { money } from "@/lib/format";
import { FieldHint } from "@/components/field-hint";
import { Thumb } from "@/components/ui";

/**
 * Search live products (by title or shop, debounced) and pick them. Picked ones show as chips with a photo and a
 * remove button. `max` 1 makes it a single choice (the advert form).
 */
export function ProductPicker({
  label,
  value,
  onChange,
  max = 200,
  hint,
  error,
}: {
  label: string;
  value: PickedProduct[];
  onChange: (next: PickedProduct[]) => void;
  max?: number;
  hint?: string;
  error?: string;
}) {
  const uid = useId();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<PickedProduct[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const seq = useRef(0);
  const picked = new Set(value.map((p) => p.id));
  const full = value.length >= max;
  // Under 2 letters nothing is searched, and old results are hidden.
  const shown = q.trim().length >= 2 ? results : null;

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    const n = ++seq.current;
    const t = window.setTimeout(async () => {
      try {
        const r = await clientApi.admin.marketingProducts({ q: term });
        if (n === seq.current) {
          setResults(r);
          setFailed(null);
        }
      } catch (e) {
        if (n === seq.current) setFailed(errorMessage(e));
      } finally {
        if (n === seq.current) setLoading(false);
      }
    }, 300);
    return () => window.clearTimeout(t);
  }, [q]);

  const toggle = (p: PickedProduct) => {
    if (picked.has(p.id)) onChange(value.filter((x) => x.id !== p.id));
    else if (max === 1) onChange([p]);
    else if (!full) onChange([...value, p]);
  };

  const described = [`${uid}-hint`, error ? `${uid}-err` : null].filter(Boolean).join(" ");

  return (
    <div className="min-w-0">
      <label htmlFor={`${uid}-q`} className="mb-1.5 block text-body-sm font-medium text-ink">
        {label}
      </label>
      <div className="relative">
        <MagnifyingGlass
          size={16}
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3"
        />
        <input
          id={`${uid}-q`}
          type="search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setLoading(e.target.value.trim().length >= 2);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault();
          }}
          placeholder={ta("admin.marketing.picker.placeholder")}
          autoComplete="off"
          aria-describedby={described}
          aria-invalid={error ? true : undefined}
          aria-controls={`${uid}-results`}
          className={cn(inputClass, "pl-9")}
        />
        {loading ? <Spinner className="absolute top-1/2 right-3 -mt-2 text-ink-3" /> : null}
      </div>
      <FieldHint id={`${uid}-hint`}>
        {hint ??
          (max === 1
            ? ta("admin.marketing.picker.hintOne")
            : ta("admin.marketing.picker.hint", { max }))}
      </FieldHint>
      {error ? (
        <FieldHint id={`${uid}-err`} tone="error">
          {error}
        </FieldHint>
      ) : null}

      <div id={`${uid}-results`} aria-live="polite" className="min-w-0">
        {failed ? (
          <p className="mt-2 text-body-sm text-danger">{failed}</p>
        ) : shown ? (
          shown.length === 0 ? (
            <p className="mt-2 rounded-sm border border-dashed border-line px-3 py-3 text-body-sm text-ink-3">
              {ta("admin.marketing.picker.none", { q: q.trim() })}
            </p>
          ) : (
            <ul
              aria-label={ta("admin.marketing.picker.results", { count: shown.length })}
              className="mt-2 max-h-80 divide-y divide-line overflow-y-auto overscroll-contain rounded-sm border border-line"
            >
              {shown.map((p) => {
                const on = picked.has(p.id);
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => toggle(p)}
                      disabled={!on && full && max !== 1}
                      aria-pressed={on}
                      className={cn(
                        "flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                        on ? "bg-navy-subtle/60" : "hover:bg-row-hover",
                      )}
                    >
                      <Thumb imageKey={p.imageKey} size={40} />
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-1 text-body-sm font-medium text-ink">
                          {p.title}
                        </span>
                        <span className="block truncate text-caption text-ink-3">
                          {p.storeName}
                          {p.pricePaise !== null ? ` · ${money(p.pricePaise)}` : ""}
                        </span>
                      </span>
                      <span
                        aria-hidden="true"
                        className={cn(
                          "inline-flex size-8 shrink-0 items-center justify-center rounded-full",
                          on ? "bg-navy text-white" : "border border-control text-ink-2",
                        )}
                      >
                        {on ? <Check size={16} weight="bold" /> : <Plus size={16} />}
                      </span>
                      <span className="sr-only">
                        {on
                          ? ta("admin.marketing.picker.picked")
                          : ta("admin.marketing.picker.add")}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )
        ) : null}
      </div>

      {value.length ? (
        <div className="mt-3">
          {max > 1 ? (
            <p className="mb-2 text-caption text-ink-3">
              {ta("admin.marketing.picker.count", { count: value.length, max })}
            </p>
          ) : null}
          <ul className="flex flex-wrap gap-2">
            {value.map((p) => (
              <li
                key={p.id}
                className="flex max-w-full min-w-0 items-center gap-2 rounded-sm border border-line bg-surface py-1 pr-1 pl-1"
              >
                <Thumb imageKey={p.imageKey} size={32} />
                <span className="min-w-0">
                  <span className="block max-w-[14rem] truncate text-caption font-medium text-ink">
                    {p.title}
                  </span>
                  <span className="block max-w-[14rem] truncate text-micro text-ink-3">
                    {p.storeName}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => onChange(value.filter((x) => x.id !== p.id))}
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-xs text-ink-3 hover:bg-sunken hover:text-ink"
                  aria-label={ta("admin.marketing.picker.remove", { title: p.title })}
                >
                  <X size={14} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
