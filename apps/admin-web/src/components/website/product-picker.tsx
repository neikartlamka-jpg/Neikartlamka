"use client";

/**
 * Pick live products by hand, in order (homepage "Featured products", pinned / hidden items, collections).
 * Search (admin.marketingProducts) on top, the picked list below with position numbers, Move up / Move down
 * (keyboard), drag (pointer) and Remove. Every photo sits in a fixed square frame.
 */
import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, useState } from "react";
import { Check, MagnifyingGlass, Plus, X } from "@phosphor-icons/react";
import type { PickedProduct } from "@toumun/contracts";
import { cn, inputClass, Spinner } from "@toumun/ui-web";
import { FieldHint } from "@/components/field-hint";
import { Thumb } from "@/components/ui";
import { clientApi, errorMessage } from "@/lib/client-api";
import { money } from "@/lib/format";
import {
  DragHandle,
  moveItem,
  movedText,
  ReorderButtons,
  useAnnouncer,
  useDragReorder,
  useRefocus,
} from "./reorder";

export function ProductPicker({
  id,
  label,
  hint,
  value,
  onChange,
  max,
  ordered = true,
  error,
  emptyText,
}: {
  id: string;
  label: string;
  hint?: string;
  value: PickedProduct[];
  onChange: (next: PickedProduct[]) => void;
  max: number;
  /** Order matters (shows positions and move buttons). */
  ordered?: boolean;
  error?: string | null;
  emptyText?: string;
}) {
  const uid = useId();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<PickedProduct[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const seq = useRef(0);
  const { announce, Live } = useAnnouncer();
  const refocus = useRefocus();
  const full = value.length >= max;
  const picked = new Set(value.map((p) => p.id));

  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  /** Searches 250 ms after the last key press; older answers are ignored. */
  function search(text: string) {
    setQ(text);
    window.clearTimeout(timer.current);
    const term = text.trim();
    const n = ++seq.current;
    if (term.length < 2) {
      setResults(null);
      setFailed(null);
      setBusy(false);
      return;
    }
    timer.current = window.setTimeout(async () => {
      setBusy(true);
      try {
        const r = await clientApi.admin.marketingProducts({ q: term });
        if (n === seq.current) {
          setResults(r);
          setFailed(null);
        }
      } catch (e) {
        if (n === seq.current) setFailed(errorMessage(e, ta("admin.website.picker.failed")));
      } finally {
        if (n === seq.current) setBusy(false);
      }
    }, 250);
  }

  const move = (from: number, to: number, via?: "up" | "down") => {
    const item = value[from];
    if (!item) return;
    onChange(moveItem(value, from, to));
    announce(movedText(item.title, to, value.length));
    if (via) refocus(item.id, via);
  };
  const {
    bindList,
    start: dragStart,
    dragIndex,
    overIndex,
  } = useDragReorder((from, to) => move(from, to));

  const add = (p: PickedProduct) => {
    if (full || picked.has(p.id)) return;
    onChange([...value, p]);
    announce(ta("admin.website.picker.addedToast", { name: p.title }));
  };
  const remove = (i: number) => {
    const p = value[i];
    if (!p) return;
    onChange(value.filter((_, j) => j !== i));
    announce(ta("admin.website.picker.removedToast", { name: p.title }));
    // Keep focus in the list: the next row's Remove, else the search box.
    requestAnimationFrame(() => {
      const rows = document.querySelectorAll<HTMLButtonElement>(
        `[data-picker="${uid}"] [data-remove]`,
      );
      (rows[Math.min(i, rows.length - 1)] ?? document.getElementById(`${id}-q`))?.focus();
    });
  };

  return (
    <div className="flex min-w-0 flex-col gap-3" role="group" aria-labelledby={`${id}-label`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p id={`${id}-label`} className="text-body-sm font-medium text-ink">
          {label}
        </p>
        <p className="num text-caption text-ink-3" aria-live="polite">
          {ta("admin.website.picker.picked", { count: value.length, max })}
        </p>
      </div>
      <div>
        <label htmlFor={`${id}-q`} className="sr-only">
          {ta("admin.website.picker.search")}
        </label>
        <div className="relative">
          <MagnifyingGlass
            size={16}
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3"
          />
          <input
            id={`${id}-q`}
            type="search"
            value={q}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              // Enter adds the first result instead of submitting the page's form.
              if (e.key === "Enter") {
                e.preventDefault();
                const first = results?.find((r) => !picked.has(r.id));
                if (first) add(first);
              }
            }}
            placeholder={ta("admin.website.picker.placeholder")}
            autoComplete="off"
            maxLength={80}
            aria-describedby={`${id}-hint${error ? ` ${id}-err` : ""}`}
            aria-invalid={error ? true : undefined}
            className={cn(inputClass, "pr-10 pl-9")}
          />
          {busy ? (
            <Spinner className="absolute top-1/2 right-3 -translate-y-1/2 text-ink-3" />
          ) : null}
        </div>
        <FieldHint id={`${id}-hint`}>{hint ?? ta("admin.website.picker.hint")}</FieldHint>
        {error ? (
          <FieldHint id={`${id}-err`} tone="error">
            {error}
          </FieldHint>
        ) : null}
      </div>

      {failed ? (
        <p role="alert" className="rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger">
          {failed}
        </p>
      ) : results ? (
        <div className="rounded-sm border border-line">
          <p className="sr-only" aria-live="polite">
            {ta("admin.website.picker.results", { count: results.length })}
          </p>
          {results.length === 0 ? (
            <p className="px-3 py-4 text-body-sm text-ink-2">
              {ta("admin.website.picker.noResults", { q: q.trim() })}
            </p>
          ) : (
            <ul
              className="max-h-72 divide-y divide-line overflow-y-auto overscroll-contain"
              aria-label={ta("admin.website.picker.search")}
            >
              {results.map((p) => {
                const isIn = picked.has(p.id);
                return (
                  <li key={p.id} className="flex min-w-0 items-center gap-3 px-3 py-2">
                    <Thumb imageKey={p.imageKey} size={40} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-body-sm font-medium text-ink">{p.title}</p>
                      <p className="truncate text-caption text-ink-3">
                        {p.storeName}
                        {p.pricePaise !== null ? ` · ${money(p.pricePaise)}` : ""}
                      </p>
                    </div>
                    {isIn ? (
                      <span className="inline-flex h-11 items-center gap-1.5 px-2 text-body-sm text-success">
                        <Check size={16} weight="bold" aria-hidden />
                        {ta("admin.website.picker.added")}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => add(p)}
                        disabled={full}
                        aria-label={ta("admin.website.picker.addNamed", { name: p.title })}
                        className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-sm px-3 text-body-sm font-medium text-navy hover:bg-navy-subtle disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Plus size={16} weight="bold" aria-hidden />
                        {ta("admin.website.picker.add")}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {full ? (
            <p className="border-t border-line px-3 py-2 text-caption text-warning">
              {ta("admin.website.picker.full", { max })}
            </p>
          ) : null}
        </div>
      ) : null}

      {value.length === 0 ? (
        <p className="rounded-sm border border-dashed border-control px-3 py-5 text-center text-body-sm text-ink-3">
          {emptyText ?? ta("admin.website.picker.none")}
        </p>
      ) : (
        <ol
          ref={bindList}
          data-picker={uid}
          className="flex flex-col divide-y divide-line rounded-sm border border-line"
        >
          {value.map((p, i) => (
            <li
              key={p.id}
              data-reorder-key={p.id}
              className={cn(
                "flex min-w-0 flex-wrap items-center gap-x-2 bg-surface py-1.5 pr-1 pl-1.5 transition-colors",
                dragIndex === i && "bg-navy-subtle/60",
                overIndex === i && dragIndex !== i && "shadow-[inset_0_2px_0_var(--color-navy)]",
              )}
            >
              {ordered ? (
                <>
                  <DragHandle name={p.title} onPointerDown={(e) => dragStart(e, i)} />
                  <span
                    className="num w-6 shrink-0 text-center text-caption font-semibold text-ink-3"
                    aria-label={ta("admin.website.picker.position", { position: i + 1 })}
                  >
                    {i + 1}
                  </span>
                </>
              ) : null}
              <Thumb imageKey={p.imageKey} size={40} />
              <div className="min-w-40 flex-1">
                <p className="truncate text-body-sm font-medium text-ink">{p.title}</p>
                <p className="truncate text-caption text-ink-3">
                  {p.storeName}
                  {p.pricePaise !== null ? ` · ${money(p.pricePaise)}` : ""}
                </p>
              </div>
              {/* Narrow phones: the buttons wrap to their own line under the product. */}
              <span className="ml-auto flex shrink-0">
                {ordered ? (
                  <ReorderButtons index={i} count={value.length} name={p.title} onMove={move} />
                ) : null}
                <button
                  type="button"
                  data-remove
                  onClick={() => remove(i)}
                  aria-label={ta("admin.website.removeNamed", { name: p.title })}
                  title={ta("admin.website.remove")}
                  className="inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-ink-3 hover:bg-danger-subtle hover:text-danger"
                >
                  <X size={18} aria-hidden />
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}
      <Live />
    </div>
  );
}
