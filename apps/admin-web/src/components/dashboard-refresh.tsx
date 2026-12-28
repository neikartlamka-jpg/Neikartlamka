"use client";

import { ta } from "@toumun/i18n/admin";
import { useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowClockwise } from "@phosphor-icons/react";
import { Button } from "@toumun/ui-web";

const REFRESH_MS = 60_000;

/**
 * Keeps the dashboard live: re-fetches every minute while the tab is visible (never while a dialog is open, so a
 * half-typed reassignment reason isn't lost), and at once when the tab comes back into view.
 */
export function DashboardRefresh() {
  const router = useRouter();
  const [pending, start] = useTransition();
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      if (document.querySelector("dialog[open]")) return;
      start(() => router.refresh());
    };
    const t = window.setInterval(tick, REFRESH_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [router]);
  return (
    <Button
      variant="secondary"
      onClick={() => start(() => router.refresh())}
      loading={pending}
      title={ta("admin.dashboard.autoRefresh")}
    >
      <ArrowClockwise size={18} aria-hidden />
      {ta("admin.dashboard.refresh")}
    </Button>
  );
}
