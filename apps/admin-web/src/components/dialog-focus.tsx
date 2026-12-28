"use client";

import { useEffect } from "react";

const TABBABLE = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type=hidden])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  "iframe",
  "[contenteditable]:not([contenteditable=false])",
  "[tabindex]",
].join(",");

/** What Tab can land on inside `root`, in order (one stop per radio group, as the browser does). */
function tabbables(root: HTMLElement): HTMLElement[] {
  const seenGroups = new Set<string>();
  return [...root.querySelectorAll<HTMLElement>(TABBABLE)].filter((el) => {
    if (el.tabIndex < 0 || el.closest("[inert]") || el.closest("fieldset:disabled")) return false;
    if (!el.getClientRects().length || getComputedStyle(el).visibility === "hidden") return false;
    if (el instanceof HTMLInputElement && el.type === "radio" && el.name) {
      const key = `${el.form?.id ?? ""}|${el.name}`;
      const group = [...root.querySelectorAll<HTMLInputElement>(`input[type=radio]`)].filter(
        (r) => r.name === el.name && r.form === el.form && !r.disabled,
      );
      const stop = group.find((r) => r.checked) ?? group[0];
      if (stop !== el || seenGroups.has(key)) return false;
      seenGroups.add(key);
    }
    return true;
  });
}

/**
 * Keeps Tab inside an open modal dialog (WAI-ARIA dialog pattern). A native modal <dialog> makes the page behind it
 * inert, but Tab past its last control still leaves the page for the browser's own toolbar; here Tab on the last
 * control goes to the first and Shift+Tab on the first goes to the last. Esc and focus return on close stay native.
 * Mounted once for the whole panel, so every <dialog> (confirm, action, sheet, palette, forms) gets it.
 */
export function DialogFocusTrap() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
      const open = [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")].filter((d) =>
        d.matches(":modal"),
      );
      const dialog = open[open.length - 1];
      if (!dialog) return;
      const items = tabbables(dialog);
      const active = document.activeElement as HTMLElement | null;
      if (!items.length) {
        e.preventDefault();
        dialog.focus();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (!active || !dialog.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && (active === first || active === dialog)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return null;
}
