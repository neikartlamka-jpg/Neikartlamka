"use client";

import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Archive, ArrowCounterClockwise, Pause, Play } from "@phosphor-icons/react";
import type { CouponState } from "@toumun/contracts";
import { Button } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { toast } from "@/components/toast";
import { undoToast } from "@/components/undo-toast";

/**
 * Pause / resume and archive / restore, instantly, with "Undo" for a few seconds (phase2plan.md 2: reversible
 * actions don't ask first). Pausing stops the code working from the customer's next checkout.
 */
export function CouponActions({
  id,
  code,
  state,
  size = "sm",
}: {
  id: string;
  code: string;
  state: CouponState;
  size?: "sm" | "md";
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  async function run(
    key: string,
    act: () => Promise<unknown>,
    done: string,
    undo: () => Promise<unknown>,
  ) {
    setBusy(key);
    try {
      await act();
      undoToast(done, async () => {
        await undo();
        router.refresh();
      });
      router.refresh();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(null);
    }
  }

  const pause = () => clientApi.admin.couponSetActive({ id, active: false });
  const resume = () => clientApi.admin.couponSetActive({ id, active: true });
  const archive = () => clientApi.admin.couponArchive({ id, archived: true });
  const restore = () => clientApi.admin.couponArchive({ id, archived: false });

  if (state === "archived")
    return (
      <Button
        size={size}
        variant="secondary"
        loading={busy === "restore"}
        onClick={() =>
          run("restore", restore, ta("admin.coupons.done.restored", { code }), archive)
        }
        aria-label={ta("admin.coupons.action.restoreCode", { code })}
      >
        <ArrowCounterClockwise size={16} aria-hidden />
        {ta("admin.marketing.restore")}
      </Button>
    );

  return (
    <div className="flex flex-wrap gap-2">
      {state === "active" || state === "scheduled" ? (
        <Button
          size={size}
          variant="secondary"
          loading={busy === "pause"}
          onClick={() => run("pause", pause, ta("admin.coupons.done.paused", { code }), resume)}
          aria-label={ta("admin.coupons.action.pauseCode", { code })}
        >
          <Pause size={16} aria-hidden />
          {ta("admin.marketing.pause")}
        </Button>
      ) : null}
      {state === "paused" ? (
        <Button
          size={size}
          variant="secondary"
          loading={busy === "resume"}
          onClick={() => run("resume", resume, ta("admin.coupons.done.resumed", { code }), pause)}
          aria-label={ta("admin.coupons.action.resumeCode", { code })}
        >
          <Play size={16} aria-hidden />
          {ta("admin.marketing.resume")}
        </Button>
      ) : null}
      <Button
        size={size}
        variant="ghost"
        loading={busy === "archive"}
        onClick={() =>
          run("archive", archive, ta("admin.coupons.done.archived", { code }), restore)
        }
        aria-label={ta("admin.coupons.action.archiveCode", { code })}
      >
        <Archive size={16} aria-hidden />
        {ta("admin.marketing.archive")}
      </Button>
    </div>
  );
}
