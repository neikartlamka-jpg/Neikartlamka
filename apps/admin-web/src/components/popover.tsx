"use client";

/**
 * Small anchored menus and popovers (column chooser, saved views, export, account menu).
 *
 *   <Popover label="Columns" trigger={<><Columns /> Columns</>}>{(close) => <…/>}</Popover>
 *
 * Opens below its button, right-aligned by default, never wider than the screen; closes on Escape, outside
 * click and focus leaving; focus returns to the button.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@toumun/ui-web";

export function Popover({
  trigger,
  label,
  children,
  align = "end",
  className,
  panelClassName,
  triggerClassName,
  role = "dialog",
  labelOnButton = true,
}: {
  /** Set false when the trigger's own text names it (the label still names the panel). */
  labelOnButton?: boolean;
  trigger: ReactNode;
  /** Accessible name of the button (and the panel). */
  label: string;
  children: (close: () => void) => ReactNode;
  align?: "start" | "end";
  className?: string;
  panelClassName?: string;
  triggerClassName?: string;
  role?: "dialog" | "menu";
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = () => setOpen(false);

  // Focus goes back to the button when the panel closes with focus inside it (Esc, a choice, "close").
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const a = document.activeElement;
    if (!a || a === document.body) btn.current?.focus();
  }, [open]);

  // Leaving the popover with the keyboard closes it.
  useEffect(() => {
    const el = box.current;
    if (!el || !open) return;
    const out = (e: FocusEvent) => {
      // Only when focus moves to something outside. (Null = it went nowhere, e.g. the focused button got
      // disabled while saving; outside clicks are handled by pointerdown.)
      const to = e.relatedTarget as Node | null;
      if (to && !el.contains(to)) setOpen(false);
    };
    el.addEventListener("focusout", out);
    return () => el.removeEventListener("focusout", out);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        btn.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div ref={box} className={cn("relative", className)}>
      <button
        ref={btn}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-haspopup={role === "menu" ? "menu" : "dialog"}
        aria-label={labelOnButton ? label : undefined}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "inline-flex h-10 items-center gap-2 rounded-sm border border-line bg-surface px-3 text-body-sm font-medium text-ink-2 transition-colors hover:border-control hover:text-ink aria-expanded:border-control aria-expanded:text-ink",
          triggerClassName,
        )}
      >
        {trigger}
      </button>
      {open ? (
        <div
          id={id}
          role={role === "menu" ? "menu" : "dialog"}
          aria-label={label}
          className={cn(
            "popover-motion absolute top-full z-40 mt-1.5 w-72 max-w-[calc(100vw-2rem)] rounded-md border border-line bg-surface p-1.5 text-ink shadow-e2",
            align === "end" ? "right-0" : "left-0",
            panelClassName,
          )}
        >
          {children(close)}
        </div>
      ) : null}
    </div>
  );
}
