"use client";

import { useEffect, useRef } from "react";

/**
 * Opens a menu after the mouse rests on it for 120 ms and closes it 200 ms after the mouse leaves,
 * so passing over the bar never flickers menus open. Mouse only: touch and keyboard use click.
 */
export function useHoverIntent(setOpen: (open: boolean) => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const schedule = (open: boolean, ms: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(open), ms);
  };
  return {
    onPointerEnter: (e: React.PointerEvent) => {
      if (e.pointerType === "mouse") schedule(true, 120);
    },
    onPointerLeave: (e: React.PointerEvent) => {
      if (e.pointerType === "mouse") schedule(false, 200);
    },
  };
}
