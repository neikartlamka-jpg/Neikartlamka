"use client";

import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pause, Play, XCircle } from "@phosphor-icons/react";
import type { AdState } from "@toumun/contracts";
import { Button } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { toast } from "@/components/toast";
import { undoToast } from "@/components/undo-toast";

/** Pause / resume at once (with "Undo"); cancelling asks first and can't be undone. */
export function AdActions({
  id,
  title,
  state,
  size = "sm",
}: {
  id: string;
  title: string;
  state: AdState;
  size?: "sm" | "md";
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  if (state === "ended" || state === "cancelled") return null;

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
  const pause = () => clientApi.admin.adSetStatus({ id, action: "pause" });
  const resume = () => clientApi.admin.adSetStatus({ id, action: "resume" });

  return (
    <div className="flex flex-wrap gap-2">
      {state === "paused" ? (
        <Button
          size={size}
          variant="secondary"
          loading={busy === "resume"}
          onClick={() => run("resume", resume, ta("admin.ads.done.resumed"), pause)}
          aria-label={ta("admin.ads.action.resumeNamed", { title })}
        >
          <Play size={16} aria-hidden />
          {ta("admin.marketing.resume")}
        </Button>
      ) : (
        <Button
          size={size}
          variant="secondary"
          loading={busy === "pause"}
          onClick={() => run("pause", pause, ta("admin.ads.done.paused"), resume)}
          aria-label={ta("admin.ads.action.pauseNamed", { title })}
        >
          <Pause size={16} aria-hidden />
          {ta("admin.marketing.pause")}
        </Button>
      )}
      <ConfirmDialog
        trigger={{
          label: ta("admin.ads.action.cancel"),
          variant: "ghost",
          size,
          icon: <XCircle size={16} aria-hidden />,
        }}
        title={ta("admin.ads.cancelTitle", { title })}
        body={ta("admin.ads.cancelBody")}
        confirmLabel={ta("admin.ads.action.cancel")}
        destructive
        irreversible
        reason="optional"
        done={ta("admin.ads.done.cancelled")}
        onConfirm={(reason) => clientApi.admin.adSetStatus({ id, action: "cancel", reason })}
      />
    </div>
  );
}
