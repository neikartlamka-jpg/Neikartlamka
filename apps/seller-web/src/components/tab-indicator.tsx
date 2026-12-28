"use client";

import { useLayoutEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * One underline that slides to the current tab (spec §6: 200 ms, ease-out-strong, transform only).
 * Place it as the last child of a `relative group` tab list (the <ul>) whose current link has aria-current="page". Until it has
 * measured, the strip keeps its static underline, so the tabs work without JavaScript too.
 */
export function TabIndicator() {
  const bar = useRef<HTMLLIElement>(null);
  const path = usePathname();
  const query = useSearchParams().toString();

  useLayoutEffect(() => {
    const el = bar.current;
    const strip = el?.parentElement;
    if (!el || !strip) return;
    const place = () => {
      const on = strip.querySelector<HTMLElement>('[aria-current="page"]');
      if (!on) {
        el.style.setProperty("--w", "0");
        return;
      }
      const s = strip.getBoundingClientRect();
      const r = on.getBoundingClientRect();
      el.style.setProperty("--x", `${r.left - s.left}px`);
      el.style.setProperty("--w", String(r.width));
      // Keep the current tab in view on narrow screens.
      if (r.left < s.left || r.right > s.right)
        on.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    place();
    // Turn on sliding only after the first placement, so the bar never sweeps in from the left.
    const raf = requestAnimationFrame(() => strip.setAttribute("data-slide", ""));
    const ro = new ResizeObserver(place);
    ro.observe(strip);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [path, query]);

  return (
    <li
      ref={bar}
      aria-hidden="true"
      role="presentation"
      className="tab-indicator opacity-0 group-data-[slide]:opacity-100 group-data-[slide]:transition-transform group-data-[slide]:duration-200 group-data-[slide]:ease-out-strong"
    />
  );
}
