"use client";

import { ta } from "@toumun/i18n/admin";
import { useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowClockwise } from "@phosphor-icons/react";
import { Button } from "@toumun/ui-web";
import type { SystemFailureSource } from "@toumun/contracts";
import { clientApi } from "@/lib/client-api";
import { ConfirmDialog } from "./confirm-dialog";

const REFRESH_MS = 30_000;

/**
 * "Check again", plus a quiet re-check every 30 seconds while the tab is visible (never while hidden, never
 * while a dialog is open, so a half-typed reason isn't lost).
 */
export function SystemRefresh() {
  const router = useRouter();
  const [pending, start] = useTransition();
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      if (document.querySelector("dialog[open]")) return;
      start(() => router.refresh());
    };
    const t = window.setInterval(tick, REFRESH_MS);
    return () => window.clearInterval(t);
  }, [router]);
  return (
    <Button
      variant="secondary"
      onClick={() => start(() => router.refresh())}
      aria-describedby="system-auto-refresh"
      loading={pending}
    >
      <ArrowClockwise size={18} aria-hidden />
      {pending ? ta("admin.system.refreshing") : ta("admin.system.refresh")}
    </Button>
  );
}

/** Retry and Discard for one failed job, download or message. Both ask for a reason (kept in the audit log). */
export function FailureActions({
  source,
  id,
  what,
}: {
  source: SystemFailureSource;
  id: string;
  /** Plain name of the thing, used in the dialog text. */
  what: string;
}) {
  return (
    <div className="flex shrink-0 flex-wrap gap-2">
      <ConfirmDialog
        trigger={{ label: ta("admin.system.failures.retry"), variant: "secondary" }}
        title={ta("admin.system.failures.retryTitle")}
        body={ta("admin.system.failures.retryBody", { what })}
        confirmLabel={ta("admin.system.failures.retry")}
        reason="required"
        reasonHint={ta("admin.system.failures.reasonHint")}
        done={ta("admin.system.failures.retried")}
        onConfirm={(reason) => clientApi.admin.system.retry({ source, id, reason: reason ?? "" })}
      />
      <ConfirmDialog
        trigger={{ label: ta("admin.system.failures.discard"), variant: "ghost" }}
        title={ta("admin.system.failures.discardTitle")}
        body={ta("admin.system.failures.discardBody", { what })}
        confirmLabel={ta("admin.system.failures.discard")}
        destructive
        reason="required"
        reasonHint={ta("admin.system.failures.reasonHint")}
        done={ta("admin.system.failures.discarded")}
        onConfirm={(reason) => clientApi.admin.system.discard({ source, id, reason: reason ?? "" })}
      />
    </div>
  );
}
