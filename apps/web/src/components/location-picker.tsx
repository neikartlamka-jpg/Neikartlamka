"use client";

import { useRef, useTransition } from "react";
import { CaretDown, Check, MapPin, X } from "@/components/icons";
import { cn } from "@toumun/ui-web";
import { setLocality } from "@/lib/actions";
import { useT } from "@toumun/i18n/react";

export interface Locality {
  id: string;
  name: string;
  pincode: string;
  serviceable: boolean;
}

/** "Deliver to" chip + native <dialog> (focus trap, Esc and backdrop handled by the platform). */
export function LocationPicker({
  current,
  pincode,
  localities,
  variant = "default",
}: {
  current: string;
  pincode: string;
  localities: Locality[];
  /** "dark" sits on the navy header; "strip" is the one-line bar under the phone header. */
  variant?: "default" | "dark" | "strip";
}) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const [pending, start] = useTransition();

  return (
    <>
      {variant === "strip" ? (
        <button
          type="button"
          onClick={() => ref.current?.showModal()}
          className="group flex h-11 w-full min-w-0 items-center gap-2 text-left text-body-sm text-ink"
          aria-haspopup="dialog"
        >
          <MapPin size={18} aria-hidden className="shrink-0 text-navy" />
          <span className="min-w-0 truncate">
            {t("web.location.deliverTo")} <span className="font-semibold">{current}</span>
            <span className="tabular-nums"> · {pincode}</span>
          </span>
          <CaretDown size={14} aria-hidden className="shrink-0 text-ink-3" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => ref.current?.showModal()}
          className={cn(
            "group inline-flex h-12 max-w-full min-w-0 items-center gap-2 rounded-sm px-2 text-left transition-colors sm:px-2.5",
            variant === "dark" ? "text-white hover:bg-white/10" : "text-ink hover:bg-sunken",
          )}
          aria-haspopup="dialog"
        >
          <MapPin size={20} aria-hidden className="shrink-0" />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span
              className={cn(
                "text-caption leading-4",
                variant === "dark" ? "text-white/75" : "text-ink-3",
              )}
            >
              {t("web.location.deliverTo")}
            </span>
            <span className="flex min-w-0 text-body-sm leading-5 font-semibold whitespace-nowrap">
              <span className="truncate">{current}</span>
              <span className="shrink-0 tabular-nums">&nbsp;· {pincode}</span>
            </span>
          </span>
          <CaretDown
            size={14}
            aria-hidden
            className={cn("shrink-0", variant === "dark" ? "text-white/75" : "text-ink-3")}
          />
        </button>
      )}

      <dialog
        ref={ref}
        aria-labelledby="loc-title"
        {...{ closedby: "any" }}
        className="sheet m-auto w-[min(28rem,calc(100vw-2rem))] rounded-md bg-surface p-0 text-ink shadow-e2"
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 id="loc-title" className="text-h3 font-semibold">
            {t("web.location.title")}
          </h2>
          <button
            type="button"
            aria-label={t("web.chrome.close")}
            onClick={() => ref.current?.close()}
            className="inline-flex size-10 items-center justify-center rounded-sm hover:bg-sunken"
          >
            <X size={18} aria-hidden />
          </button>
        </div>
        <p className="px-5 pt-4 text-body-sm text-ink-2">
          {t("web.location.body")}
        </p>
        <ul className="max-h-[60vh] overflow-y-auto overscroll-contain px-3 py-3" aria-busy={pending}>
          {localities.map((l) => {
            const selected = l.name === current;
            return (
              <li key={l.id}>
                <button
                  type="button"
                  disabled={!l.serviceable || pending}
                  aria-current={selected || undefined}
                  onClick={() =>
                    start(async () => {
                      await setLocality(l.id);
                      ref.current?.close();
                    })
                  }
                  className={cn(
                    "flex min-h-12 w-full items-center justify-between gap-3 rounded-sm px-3 text-left hover:bg-sunken disabled:opacity-50",
                    selected && "bg-navy-subtle hover:bg-navy-subtle",
                  )}
                >
                  <span>
                    <span className="block text-body font-medium text-ink">{l.name}</span>
                    <span className="block text-caption text-ink-3">
                      {l.serviceable ? l.pincode : t("web.location.notYet", { pincode: l.pincode })}
                    </span>
                  </span>
                  {selected ? (
                    <Check size={18} weight="bold" aria-label={t("web.location.selected")} className="text-navy" />
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      </dialog>
    </>
  );
}
