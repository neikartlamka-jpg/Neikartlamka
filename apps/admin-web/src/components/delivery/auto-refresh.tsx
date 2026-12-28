"use client";

import { ta } from "@toumun/i18n/admin";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowClockwise } from "@phosphor-icons/react";
import { cn } from "@toumun/ui-web";

const stamp = (d: Date) =>
  d
    .toLocaleTimeString("en-IN", {
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit",
      timeZone: "Asia/Kolkata",
    })
    .toLowerCase();

/**
 * Refreshes the page's server data every `seconds` while the tab is visible (and at once when it comes back), without
 * a reload or layout shift. Shows when it last refreshed; "Refresh now" for the impatient.
 */
export function AutoRefresh({ seconds = 15, at }: { seconds?: number; at: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") start(() => router.refresh());
    };
    const t = setInterval(tick, seconds * 1000);
    const onVis = () => {
      setPaused(document.visibilityState !== "visible");
      tick();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [router, seconds]);

  return (
    <span className="inline-flex items-center gap-2 text-caption text-ink-3">
      <span className="num min-w-[9.5rem] text-right max-sm:text-left">
        {paused
          ? ta("admin.delivery.live.paused")
          : ta("admin.delivery.live.updated", { time: stamp(new Date(at)) })}
      </span>
      <button
        type="button"
        onClick={() => start(() => router.refresh())}
        aria-label={ta("admin.delivery.live.refreshNow")}
        title={ta("admin.delivery.live.refreshNow")}
        className="inline-flex size-11 items-center justify-center rounded-sm text-ink-2 hover:bg-sunken hover:text-ink"
      >
        <ArrowClockwise
          size={18}
          aria-hidden
          className={cn(pending && "animate-spin motion-reduce:animate-none")}
        />
      </button>
    </span>
  );
}
