"use client";

/** Put an own-store product on sale, hide it (with an optional reason and an Undo toast), or bring it back. */
import { ta } from "@toumun/i18n/admin";
import { EyeSlash } from "@phosphor-icons/react";
import { ActionButton } from "@/components/action-dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { clientApi } from "@/lib/client-api";

export function PublishButton({ id, status }: { id: string; status: string }) {
  const restore = status === "archived";
  return (
    <ActionButton
      variant="primary"
      label={ta(restore ? "admin.ownStore.detail.restore" : "admin.ownStore.detail.publishDraft")}
      title={ta(restore ? "admin.ownStore.detail.restore" : "admin.ownStore.detail.publishDraft")}
      confirmLabel={ta(
        restore ? "admin.ownStore.detail.restore" : "admin.ownStore.detail.publishDraft",
      )}
      done={ta(restore ? "admin.ownStore.detail.restored" : "admin.ownStore.detail.published")}
      skipConfirm
      run={() => clientApi.admin.ownStore.setStatus({ id, status: "active" })}
    />
  );
}

export function HideButton({ id, title }: { id: string; title: string }) {
  return (
    <ConfirmDialog
      trigger={{
        label: ta("admin.ownStore.detail.hide"),
        icon: <EyeSlash size={16} aria-hidden />,
      }}
      title={ta("admin.ownStore.detail.hideTitle", { title })}
      body={ta("admin.ownStore.detail.hideBody")}
      confirmLabel={ta("admin.ownStore.detail.hide")}
      destructive
      reason="optional"
      reasonHint={ta("admin.ownStore.detail.hideReasonHint")}
      done={ta("admin.ownStore.detail.hidden")}
      onConfirm={(reason) => clientApi.admin.ownStore.setStatus({ id, status: "archived", reason })}
      undo={() => clientApi.admin.ownStore.setStatus({ id, status: "active" })}
    />
  );
}
