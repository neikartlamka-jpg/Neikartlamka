"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@toumun/i18n/react";
import { cn } from "@toumun/ui-web";
import { API_URL } from "@/lib/client-api";

const POLL_MS = 30_000;

/**
 * Keeps an order page current without reloading it.
 *
 * Listens to the API's order stream (`/orders/:id/events` for the signed-in owner, `/track/:token/events`
 * for the guest link). Each status event re-renders the page on the server (router.refresh keeps scroll and
 * focus) and is announced to screen readers. If the stream can't be opened (old browser, proxy, signed out)
 * it falls back to re-reading every 30 s while the tab is visible.
 */
export function LiveOrder({ stream, active }: { stream: string; active: boolean }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [announce, setAnnounce] = useState("");
  const t = useT();

  useEffect(() => {
    if (!active) return;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    let es: EventSource | null = null;
    let readies = 0;
    let failures = 0;

    const refresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      // Several parts can change together (e.g. payment confirmed): one re-read for the burst.
      refreshTimer = setTimeout(() => startTransition(() => router.refresh()), 250);
    };
    const startPolling = () => {
      es?.close();
      es = null;
      if (pollTimer) return;
      pollTimer = setInterval(() => {
        if (document.visibilityState === "visible") router.refresh();
      }, POLL_MS);
    };

    if (typeof EventSource === "undefined") {
      startPolling();
    } else {
      es = new EventSource(`${API_URL}${stream}`, { withCredentials: true });
      es.addEventListener("ready", () => {
        failures = 0;
        // After a reconnect something may have changed while we were away.
        if (readies++ > 0) refresh();
      });
      es.addEventListener("status", (ev) => {
        try {
          const e = JSON.parse((ev as MessageEvent<string>).data) as { statusLabel?: string };
          if (e.statusLabel) setAnnounce(t("web.order.update", { status: e.statusLabel }));
        } catch {
          /* still refresh */
        }
        refresh();
      });
      es.addEventListener("unavailable", startPolling);
      es.onerror = () => {
        // The browser retries by itself; a refused stream (signed out, too many tabs) closes for good.
        failures++;
        if (es?.readyState === EventSource.CLOSED || failures >= 3) startPolling();
      };
    }

    return () => {
      es?.close();
      if (pollTimer) clearInterval(pollTimer);
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, [active, stream, router, t]);

  return (
    <p role="status" aria-live="polite" className="sr-only">
      {announce}
    </p>
  );
}

/**
 * Wraps a part of the order whose look depends on `value` (its status): when the value changes after the
 * page has loaded, the new state fades in and glows once. Nothing animates on first load or with reduced motion.
 */
export function StatusChange({ value, className, children }: { value: string; className?: string; children: ReactNode }) {
  const [seen, setSeen] = useState(value);
  const [changed, setChanged] = useState(false);
  if (seen !== value) {
    setSeen(value);
    setChanged(true);
  }
  useEffect(() => {
    if (!changed) return;
    const t = setTimeout(() => setChanged(false), 1_300);
    return () => clearTimeout(t);
  }, [changed, value]);
  return <div className={cn(className, changed && "status-changed")}>{children}</div>;
}
