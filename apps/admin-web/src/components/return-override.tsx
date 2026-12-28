"use client";

import { ta } from "@toumun/i18n/admin";
import { clientApi } from "@/lib/client-api";
import { ActionButton } from "./action-dialog";

/** Overrule a shop that turned a return down (phase1plan.md 9.3): the return is approved and a rider collects it. */
export function ReturnOverride({ id, subOrderNo }: { id: string; subOrderNo: string }) {
  return (
    <ActionButton
      size="sm"
      variant="secondary"
      label={ta("admin.returns.override.label")}
      title={ta("admin.returns.override.title", { subOrderNo })}
      body={ta("admin.returns.override.body")}
      reason="required"
      reasonLabel={ta("admin.common.reason")}
      reasonHint={ta("admin.common.shopSeesReason")}
      reasonPlaceholder={ta("admin.returns.override.placeholder")}
      confirmLabel={ta("admin.returns.override.confirm")}
      done={ta("admin.returns.override.done", { subOrderNo })}
      run={(note) => clientApi.admin.returnOverride({ id, note: note ?? "" })}
    />
  );
}
