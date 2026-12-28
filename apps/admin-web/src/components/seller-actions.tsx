"use client";

/**
 * Suspend and reactivate a shop from its page (phase2plan.md 4.2). Suspending asks for the shop's name to be
 * typed and a reason: listings are hidden, payouts held and the seller told. Reactivating takes a note and
 * releases the payout hold the suspension placed. Approving, asking for changes and rejecting happen in the
 * approval queue (seller-approvals.tsx), where the papers and the checklist are.
 */
import { ta } from "@toumun/i18n/admin";
import { Pause, Play } from "@phosphor-icons/react";
import { clientApi } from "@/lib/client-api";
import { ConfirmDialog } from "./confirm-dialog";

export function SuspendSeller({ id, shop }: { id: string; shop: string }) {
  return (
    <ConfirmDialog
      trigger={{
        label: ta("admin.sel.suspend.button"),
        icon: <Pause size={18} aria-hidden />,
        variant: "secondary",
        className: "text-danger hover:border-danger hover:bg-danger-subtle",
      }}
      title={ta("admin.sel.suspend.title", { shop })}
      body={
        <ul className="list-disc space-y-1 pl-5">
          <li>{ta("admin.sel.suspend.hidden")}</li>
          <li>{ta("admin.sel.suspend.held")}</li>
          <li>{ta("admin.sel.suspend.told")}</li>
        </ul>
      }
      destructive
      typed={shop}
      reason="required"
      reasonLabel={ta("admin.sel.suspend.reason")}
      reasonHint={ta("admin.sel.suspend.reasonHint")}
      confirmLabel={ta("admin.sel.suspend.confirm")}
      done={ta("admin.sel.suspend.done", { shop })}
      onConfirm={(reason) =>
        clientApi.admin.sellerAdmin.suspend({ id, reason: reason ?? "", confirmName: shop })
      }
    />
  );
}

export function ReactivateSeller({
  id,
  shop,
  primary = false,
}: {
  id: string;
  shop: string;
  primary?: boolean;
}) {
  return (
    <ConfirmDialog
      trigger={{
        label: ta("admin.sel.reactivate.button"),
        icon: <Play size={18} aria-hidden />,
        variant: primary ? "primary" : "secondary",
      }}
      title={ta("admin.sel.reactivate.title", { shop })}
      body={
        <ul className="list-disc space-y-1 pl-5">
          <li>{ta("admin.sel.reactivate.live")}</li>
          <li>{ta("admin.sel.reactivate.released")}</li>
        </ul>
      }
      reason="required"
      reasonLabel={ta("admin.sel.reactivate.note")}
      reasonHint={ta("admin.sel.reactivate.noteHint")}
      confirmLabel={ta("admin.sel.reactivate.confirm")}
      done={ta("admin.sel.reactivate.done", { shop })}
      onConfirm={(note) => clientApi.admin.sellerAdmin.reactivate({ id, note: note ?? "" })}
    />
  );
}
