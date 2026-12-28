"use client";

import { ta } from "@toumun/i18n/admin";
import { ArrowDown, PaperPlaneTilt, X } from "@phosphor-icons/react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { clientApi } from "@/lib/client-api";

/**
 * The confirm-then-act buttons on inventory detail pages (stock-ins, transfers). Each refreshes the page and
 * shows a toast through ConfirmDialog.
 */

export function PostReceiptButton({
  id,
  units,
  place,
}: {
  id: string;
  units: number;
  place: string;
}) {
  return (
    <ConfirmDialog
      trigger={{
        label: ta("admin.inventory.stockIn.receive"),
        variant: "primary",
        icon: <ArrowDown size={18} aria-hidden />,
      }}
      title={ta("admin.inventory.stockIn.receiveConfirmTitle", { units })}
      body={ta("admin.inventory.stockIn.receiveConfirmBody", { place })}
      confirmLabel={ta("admin.inventory.stockIn.receive")}
      done={ta("admin.inventory.stockIn.received", { units })}
      onConfirm={() => clientApi.admin.inventory.postReceipt({ id })}
    />
  );
}

export function CancelReceiptButton({ id }: { id: string }) {
  return (
    <ConfirmDialog
      trigger={{
        label: ta("admin.inventory.stockIn.cancel"),
        variant: "ghost",
        icon: <X size={16} aria-hidden />,
      }}
      title={ta("admin.inventory.stockIn.cancelTitle")}
      body={ta("admin.inventory.stockIn.cancelBody")}
      confirmLabel={ta("admin.inventory.stockIn.cancel")}
      destructive
      reason="required"
      reasonLabel={ta("admin.inventory.common.reasonLabel")}
      reasonHint={ta("admin.inventory.common.cancelReasonHint")}
      done={ta("admin.inventory.stockIn.cancelled")}
      onConfirm={(reason) => clientApi.admin.inventory.cancelReceipt({ id, reason: reason ?? "" })}
    />
  );
}

export function SendTransferButton({
  id,
  no,
  units,
  from,
  to,
}: {
  id: string;
  no: string;
  units: number;
  from: string;
  to: string;
}) {
  return (
    <ConfirmDialog
      trigger={{
        label: ta("admin.inventory.transfers.send"),
        variant: "primary",
        icon: <PaperPlaneTilt size={18} aria-hidden />,
      }}
      title={ta("admin.inventory.transfers.sendTitle", { no })}
      body={ta("admin.inventory.transfers.sendBody", { units, from, to })}
      confirmLabel={ta("admin.inventory.transfers.send")}
      done={ta("admin.inventory.transfers.sent")}
      onConfirm={() => clientApi.admin.inventory.sendTransfer({ id })}
    />
  );
}

export function CancelTransferButton({
  id,
  no,
  sent,
  from,
}: {
  id: string;
  no: string;
  sent: boolean;
  from: string;
}) {
  return (
    <ConfirmDialog
      trigger={{
        label: ta("admin.inventory.transfers.cancel"),
        variant: "ghost",
        icon: <X size={16} aria-hidden />,
      }}
      title={ta("admin.inventory.transfers.cancelTitle", { no })}
      body={
        sent
          ? ta("admin.inventory.transfers.cancelBodySent", { from })
          : ta("admin.inventory.transfers.cancelBodyDraft")
      }
      confirmLabel={ta("admin.inventory.transfers.cancel")}
      destructive
      reason="required"
      reasonLabel={ta("admin.inventory.common.reasonLabel")}
      reasonHint={ta("admin.inventory.common.cancelReasonHint")}
      done={ta("admin.inventory.transfers.cancelled")}
      onConfirm={(reason) => clientApi.admin.inventory.cancelTransfer({ id, reason: reason ?? "" })}
    />
  );
}
