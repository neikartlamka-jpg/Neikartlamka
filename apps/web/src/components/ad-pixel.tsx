"use client";

import { useEffect, useId, useRef } from "react";
import { AD_VIEW_MIN_SHARE, createAdViewTracker } from "@toumun/utils/ad-viewability";
import { adPixelSrc } from "@/lib/ads";

/**
 * Counts views of paid placements by the rule the apps use too (@toumun/utils/ad-viewability): half the card on
 * screen for a second, once per half hour on this page. Then the 1×1 counter image is fetched (no script data, no
 * referrer). Nothing is measured per frame: an IntersectionObserver reports the card crossing the halfway line.
 */
let tracker: ReturnType<typeof createAdViewTracker> | null = null;
function views() {
  tracker ??= createAdViewTracker((adId) => {
    const img = new Image(1, 1);
    img.referrerPolicy = "no-referrer";
    img.src = adPixelSrc(adId);
  });
  return tracker;
}

/** Put inside the paid card: it watches its parent element (the card). Takes no space; hidden from screen readers. */
export function AdPixel({ adId }: { adId: string | null | undefined }) {
  const ref = useRef<HTMLSpanElement>(null);
  const slot = useId();

  useEffect(() => {
    const card = ref.current?.parentElement;
    if (!adId || !card || typeof IntersectionObserver === "undefined") return;
    let onScreen = false;
    const report = () => views().setSlot(slot, onScreen && document.visibilityState === "visible" ? [adId] : []);
    const io = new IntersectionObserver(
      ([entry]) => {
        onScreen = !!entry && entry.isIntersecting && entry.intersectionRatio >= AD_VIEW_MIN_SHARE;
        report();
      },
      { threshold: [0, AD_VIEW_MIN_SHARE, 1] },
    );
    io.observe(card);
    document.addEventListener("visibilitychange", report);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", report);
      views().setSlot(slot, []);
    };
  }, [adId, slot]);

  if (!adId) return null;
  return <span ref={ref} aria-hidden="true" className="pointer-events-none absolute size-0 overflow-hidden" />;
}
