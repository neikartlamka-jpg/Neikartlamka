"use client";

/**
 * "Undo" for a few seconds after hiding, archiving or a status change (phase2plan.md 2: confirmation and recovery).
 * Not for money actions (those get a second approver and a reversing entry instead).
 *
 *   await api.admin.bannerArchive({ id });
 *   undoToast(ta("admin.banners.archived"), async () => { await api.admin.bannerRestore({ id }); router.refresh(); });
 *
 * The toast stays 8 s (paused while hovered or focused); Undo runs `undo`, then says "Undone", or shows an
 * error if it couldn't.
 */
import { ta } from "@toumun/i18n/admin";
import { errorMessage } from "@/lib/client-api";
import { toast } from "./toast";

export function undoToast(text: string, undo: () => Promise<unknown> | void, ms = 8000) {
  return toast(text, "success", {
    ms,
    action: {
      label: ta("admin.undo.undo"),
      run: () => {
        void (async () => {
          try {
            await undo();
            toast(ta("admin.undo.undone"));
          } catch (e) {
            toast(`${ta("admin.undo.failed")} ${errorMessage(e, "")}`.trim(), "error");
          }
        })();
      },
    },
  });
}
