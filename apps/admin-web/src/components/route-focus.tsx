"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Keyboard users keep their place across page changes. After a client-side navigation to a new path, focus moves to
 * the new page's heading (or <main>), so the next Tab starts in the new content instead of on <body> or on a link that
 * no longer exists (the command palette, the global search and table rows all navigate from elements that are gone
 * or left behind). Focus that is already in the new content (a section's own tab bar) or in an open dialog is left
 * alone. Query-only changes (filters, ?id= in split views) don't count as a new page.
 */
export function RouteFocus() {
  const path = usePathname();
  const last = useRef(path);

  useEffect(() => {
    if (last.current === path) return;
    last.current = path;
    const main = document.getElementById("main");
    if (!main) return;
    const active = document.activeElement;
    const kept =
      active &&
      active !== document.body &&
      active.isConnected &&
      (main.contains(active) || active.closest("dialog[open]"));
    if (kept) return;
    const heading = main.querySelector<HTMLElement>("h1");
    const target = heading ?? main;
    if (target === heading && !heading.hasAttribute("tabindex"))
      heading.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  }, [path]);

  return null;
}
