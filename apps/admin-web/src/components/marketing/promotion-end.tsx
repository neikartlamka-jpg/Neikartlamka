"use client";

import { ta } from "@toumun/i18n/admin";
import { StopCircle } from "@phosphor-icons/react";
import { clientApi } from "@/lib/client-api";
import { ActionButton } from "@/components/action-dialog";

/** Ends an approved seller offer before its end date. The shop is told why; prices go back to normal at once. */
export function PromotionEndEarly({
  id,
  title,
  store,
}: {
  id: string;
  title: string;
  store: string;
}) {
  return (
    <ActionButton
      label={ta("admin.promotions.endEarly")}
      size="sm"
      variant="secondary"
      icon={<StopCircle size={16} aria-hidden />}
      title={ta("admin.promotions.endTitle", { title })}
      body={ta("admin.promotions.endBody", { store })}
      reason="required"
      reasonPlaceholder={ta("admin.promotions.endPlaceholder")}
      reasonHint={ta("admin.promotions.endHint")}
      destructive
      confirmLabel={ta("admin.promotions.endConfirm")}
      done={ta("admin.promotions.endDone")}
      run={(reason) => clientApi.admin.promotionEnd({ id, reason: reason ?? "" })}
    />
  );
}
