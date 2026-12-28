"use client";

import { useEffect, type RefObject } from "react";

/**
 * Closes a modal <dialog> when its backdrop is clicked (a click whose target is the dialog box itself, i.e.
 * outside its content). `always` closes on any click inside it too (picture viewers). Esc already closes it.
 */
export function useBackdropClose(ref: RefObject<HTMLDialogElement | null>, always = false) {
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const onClick = (e: MouseEvent) => {
      if (always || e.target === d) d.close();
    };
    d.addEventListener("click", onClick);
    return () => d.removeEventListener("click", onClick);
  }, [ref, always]);
}

/** Groups list rows by their `group`, keeping order and each row's overall index (for aria-activedescendant). */
export function groupRows<T extends { group: string }>(rows: T[]) {
  const out: { group: string; items: { row: T; index: number }[] }[] = [];
  rows.forEach((row, index) => {
    const last = out[out.length - 1];
    if (last && last.group === row.group) last.items.push({ row, index });
    else out.push({ group: row.group, items: [{ row, index }] });
  });
  return out;
}
