"use client";

import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Archive, ArrowCounterClockwise, Pause, Play, StopCircle } from "@phosphor-icons/react";
import type { OfferState } from "@toumun/contracts";
import { Button } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { toast } from "@/components/toast";
import { undoToast } from "@/components/undo-toast";

/**
 * Pause / resume and archive / restore run at once with "Undo". Ending asks first: an ended offer can't start
 * again (create a new one instead).
 */
export function OfferActions({
  id,
  title,
  state,
  size = "sm",
}: {
  id: string;
  title: string;
  state: OfferState;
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
  const pause = () => clientApi.admin.offerSetStatus({ id, action: "pause" });
  const resume = () => clientApi.admin.offerSetStatus({ id, action: "resume" });
  const archive = () => clientApi.admin.offerArchive({ id, archived: true });
  const restore = () => clientApi.admin.offerArchive({ id, archived: false });

  if (state === "archived")
    return (
      <Button
        size={size}
        variant="secondary"
        loading={busy === "restore"}
        onClick={() => run("restore", restore, ta("admin.offers.done.restored"), archive)}
        aria-label={ta("admin.offers.action.restoreNamed", { title })}
      >
        <ArrowCounterClockwise size={16} aria-hidden />
        {ta("admin.marketing.restore")}
      </Button>
    );

  return (
    <div className="flex flex-wrap gap-2">
      {state === "live" ? (
        <Button
          size={size}
          variant="secondary"
          loading={busy === "pause"}
          onClick={() => run("pause", pause, ta("admin.offers.done.paused"), resume)}
          aria-label={ta("admin.offers.action.pauseNamed", { title })}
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
          onClick={() => run("resume", resume, ta("admin.offers.done.resumed"), pause)}
          aria-label={ta("admin.offers.action.resumeNamed", { title })}
        >
          <Play size={16} aria-hidden />
          {ta("admin.marketing.resume")}
        </Button>
      ) : null}
      {state === "live" || state === "paused" || state === "scheduled" ? (
        <ConfirmDialog
          trigger={{
            label: ta("admin.offers.action.end"),
            variant: "ghost",
            size,
            icon: <StopCircle size={16} aria-hidden />,
          }}
          title={ta("admin.offers.endTitle", { title })}
          body={ta("admin.offers.endBody")}
          confirmLabel={ta("admin.offers.action.end")}
          destructive
          irreversible
          reason="optional"
          done={ta("admin.offers.done.ended")}
          onConfirm={(reason) => clientApi.admin.offerSetStatus({ id, action: "end", reason })}
        />
      ) : null}
      {state === "ended" ? (
        <Button
          size={size}
          variant="ghost"
          loading={busy === "archive"}
          onClick={() => run("archive", archive, ta("admin.offers.done.archived"), restore)}
          aria-label={ta("admin.offers.action.archiveNamed", { title })}
        >
          <Archive size={16} aria-hidden />
          {ta("admin.marketing.archive")}
        </Button>
      ) : null}
    </div>
  );
}
