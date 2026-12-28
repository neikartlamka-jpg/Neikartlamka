"use client";

import { ta } from "@toumun/i18n/admin";
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle, WarningCircle, X } from "@phosphor-icons/react";

type Toast = {
  id: number;
  text: string;
  tone: "success" | "error";
  /** A button in the toast, e.g. "Undo" (see undo-toast.tsx). */
  action?: { label: string; run: () => void };
  /** How long it stays, in ms (default 4 s, 7 s for errors). */
  ms?: number;
};
const EVENT = "tb-toast";
let seq = 0;

/** Shows a short confirmation at the bottom of the screen, e.g. toast("Seller approved"). */
export function toast(
  text: string,
  tone: Toast["tone"] = "success",
  extra?: Pick<Toast, "action" | "ms">,
) {
  const id = ++seq;
  window.dispatchEvent(new CustomEvent<Toast>(EVENT, { detail: { id, text, tone, ...extra } }));
  return id;
}

/** Removes a toast early (e.g. once its Undo ran). */
export function dismissToast(id: number) {
  window.dispatchEvent(new CustomEvent<number>(`${EVENT}-dismiss`, { detail: id }));
}

const EXIT_MS = 150;

/**
 * Toasts rise in (CSS @starting-style), wait 4 s (7 s for errors), then fade down.
 * The countdown pauses while the pointer or keyboard focus is on a toast.
 */
export function Toaster() {
  const [items, setItems] = useState<(Toast & { leaving?: boolean })[]>([]);
  const timers = useRef(new Map<number, { left: number; started: number; handle?: number }>());
  const paused = useRef(false);

  const leave = useCallback((id: number) => {
    timers.current.delete(id);
    setItems((all) => all.map((x) => (x.id === id ? { ...x, leaving: true } : x)));
    window.setTimeout(() => setItems((all) => all.filter((x) => x.id !== id)), EXIT_MS);
  }, []);

  const arm = useCallback(
    (id: number) => {
      const t = timers.current.get(id);
      if (!t) return;
      t.started = Date.now();
      t.handle = window.setTimeout(() => leave(id), t.left);
    },
    [leave],
  );

  useEffect(() => {
    const on = (e: Event) => {
      const t = (e as CustomEvent<Toast>).detail;
      // The same message again (e.g. "Saved" twice) replaces the earlier copy instead of stacking.
      const same = (x: Toast) => x.text === t.text && x.tone === t.tone && !x.action && !t.action;
      setItems((all) => {
        for (const x of all) {
          if (same(x)) {
            window.clearTimeout(timers.current.get(x.id)?.handle);
            timers.current.delete(x.id);
          }
        }
        return [...all.filter((x) => !x.leaving && !same(x)).slice(-2), t];
      });
      timers.current.set(t.id, {
        left: t.ms ?? (t.tone === "error" ? 7000 : 4000),
        started: Date.now(),
      });
      if (!paused.current) arm(t.id);
    };
    const off = (e: Event) => {
      const id = (e as CustomEvent<number>).detail;
      window.clearTimeout(timers.current.get(id)?.handle);
      leave(id);
    };
    window.addEventListener(EVENT, on);
    window.addEventListener(`${EVENT}-dismiss`, off);
    const all = timers.current;
    return () => {
      window.removeEventListener(EVENT, on);
      window.removeEventListener(`${EVENT}-dismiss`, off);
      for (const t of all.values()) window.clearTimeout(t.handle);
    };
  }, [arm, leave]);

  const box = useRef<HTMLDivElement>(null);
  const pause = () => {
    if (paused.current) return;
    paused.current = true;
    for (const t of timers.current.values()) {
      window.clearTimeout(t.handle);
      t.left = Math.max(800, t.left - (Date.now() - t.started));
    }
  };
  const resume = () => {
    if (!paused.current) return;
    paused.current = false;
    for (const id of timers.current.keys()) arm(id);
  };

  // Pause while the pointer or keyboard focus is on a toast (WCAG 2.2.1), resume when it leaves.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const out = (e: FocusEvent) => {
      if (!el.contains(e.relatedTarget as Node | null)) resume();
    };
    el.addEventListener("pointerenter", pause);
    el.addEventListener("pointerleave", resume);
    el.addEventListener("focusin", pause);
    el.addEventListener("focusout", out);
    return () => {
      el.removeEventListener("pointerenter", pause);
      el.removeEventListener("pointerleave", resume);
      el.removeEventListener("focusin", pause);
      el.removeEventListener("focusout", out);
    };
  });

  return (
    <div
      ref={box}
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-4 z-60 flex flex-col items-center gap-2 px-4 md:right-6 md:left-auto md:items-end"
    >
      {items.map((t) => (
        <div
          key={t.id}
          role={t.tone === "error" ? "alert" : "status"}
          data-leaving={t.leaving ? "" : undefined}
          className="max-w-sm toast-motion pointer-events-auto flex w-full items-start gap-3 rounded-md bg-ink px-4 py-3 text-body-sm text-white shadow-e2"
        >
          {t.tone === "success" ? (
            <CheckCircle size={20} weight="fill" aria-hidden className="mt-px shrink-0 text-live" />
          ) : (
            <WarningCircle
              size={20}
              weight="fill"
              aria-hidden
              className="text-danger-on-dark mt-px shrink-0"
            />
          )}
          <p className="flex-1">{t.text}</p>
          {t.action ? (
            <button
              type="button"
              onClick={() => {
                t.action?.run();
                leave(t.id);
              }}
              className="-my-1 inline-flex h-8 shrink-0 items-center rounded-xs px-2.5 text-body-sm font-semibold text-white underline-offset-2 ring-1 ring-white/30 hover:bg-white/10"
            >
              {t.action.label}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => leave(t.id)}
            className="-m-2 inline-flex size-8 shrink-0 items-center justify-center rounded-xs text-white/70 hover:text-white"
            aria-label={ta("admin.common.dismiss")}
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}
