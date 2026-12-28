"use client";

import { ta } from "@toumun/i18n/admin";
import { CheckCircle, XCircle } from "@phosphor-icons/react";
import { clientApi } from "@/lib/client-api";
import { ActionButton } from "./action-dialog";

/** Approve / reject for whatever is waiting on a product: a new listing or an edit to a live one. */
export function ProductDecision({
  id,
  kind,
  title,
  size = "md",
}: {
  id: string;
  kind: "new" | "edit";
  title: string;
  size?: "sm" | "md";
}) {
  const isNew = kind === "new";
  return (
    <>
      <ActionButton
        label={isNew ? ta("admin.common.reject") : ta("admin.products.decision.rejectEdit")}
        size={size}
        variant="ghost"
        icon={<XCircle size={18} aria-hidden />}
        title={
          isNew
            ? ta("admin.products.decision.rejectNewTitle", { title })
            : ta("admin.products.decision.rejectEditTitle")
        }
        body={
          isNew
            ? ta("admin.products.decision.rejectNewBody")
            : ta("admin.products.decision.rejectEditBody")
        }
        reason="required"
        reasonPlaceholder={
          isNew
            ? ta("admin.products.decision.rejectNewPlaceholder")
            : ta("admin.products.decision.rejectEditPlaceholder")
        }
        reasonHint={ta("admin.products.decision.rejectHint")}
        destructive
        confirmLabel={
          isNew
            ? ta("admin.products.decision.rejectNewConfirm")
            : ta("admin.products.decision.rejectEditConfirm")
        }
        done={
          isNew
            ? ta("admin.products.decision.rejectNewDone")
            : ta("admin.products.decision.rejectEditDone")
        }
        run={(reason) => clientApi.admin.productDecision({ id, decision: "reject", reason })}
      />
      <ActionButton
        label={
          isNew
            ? ta("admin.products.decision.approveNew")
            : ta("admin.products.decision.approveEdit")
        }
        size={size}
        variant="primary"
        icon={<CheckCircle size={18} aria-hidden />}
        title={
          isNew
            ? ta("admin.products.decision.approveNewTitle", { title })
            : ta("admin.products.decision.approveEditTitle")
        }
        body={
          isNew
            ? ta("admin.products.decision.approveNewBody")
            : ta("admin.products.decision.approveEditBody")
        }
        confirmLabel={
          isNew
            ? ta("admin.products.decision.approveNew")
            : ta("admin.products.decision.approveEdit")
        }
        done={
          isNew
            ? ta("admin.products.decision.approveNewDone")
            : ta("admin.products.decision.approveEditDone")
        }
        run={() => clientApi.admin.productDecision({ id, decision: "approve" })}
      />
    </>
  );
}

export function PromotionDecision({ id, title }: { id: string; title: string }) {
  return (
    <>
      <ActionButton
        label={ta("admin.common.reject")}
        size="sm"
        variant="ghost"
        title={ta("admin.promotions.decision.rejectTitle", { title })}
        body={ta("admin.promotions.decision.rejectBody")}
        reason="required"
        reasonPlaceholder={ta("admin.promotions.decision.rejectPlaceholder")}
        destructive
        confirmLabel={ta("admin.promotions.decision.rejectConfirm")}
        done={ta("admin.promotions.decision.rejectDone")}
        run={(reason) => clientApi.admin.promotionDecision({ id, decision: "reject", reason })}
      />
      <ActionButton
        label={ta("admin.common.approve")}
        size="sm"
        variant="primary"
        title={ta("admin.promotions.decision.approveTitle", { title })}
        body={ta("admin.promotions.decision.approveBody")}
        confirmLabel={ta("admin.promotions.decision.approveConfirm")}
        done={ta("admin.promotions.decision.approveDone")}
        run={() => clientApi.admin.promotionDecision({ id, decision: "approve" })}
      />
    </>
  );
}

/** Refunds outside the automatic rules (phase1plan.md 9.3): approve sends it, reject closes it with a reason. */
export function RefundDecision({
  id,
  amount,
  order,
  manual = false,
  approveVariant = "primary",
}: {
  id: string;
  amount: string;
  order: string;
  /** Cash-on-delivery refund: there is no gateway payment; the admin sends it to the customer's UPI ID by hand. */
  manual?: boolean;
  /** "secondary" where the page already has its one primary button (the order page). */
  approveVariant?: "primary" | "secondary";
}) {
  return (
    <>
      <ActionButton
        label={ta("admin.common.reject")}
        size="sm"
        variant="ghost"
        icon={<XCircle size={16} aria-hidden />}
        title={ta("admin.refunds.decision.rejectTitle", { amount, order })}
        body={ta("admin.refunds.decision.rejectBody")}
        reason="required"
        reasonPlaceholder={ta("admin.refunds.decision.rejectPlaceholder")}
        reasonHint={ta("admin.refunds.decision.customerSees")}
        destructive
        confirmLabel={ta("admin.refunds.decision.rejectConfirm")}
        done={ta("admin.refunds.decision.rejectDone")}
        run={(note) => clientApi.admin.refundDecision({ id, decision: "reject", note })}
      />
      <ActionButton
        label={ta("admin.common.approve")}
        size="sm"
        variant={approveVariant}
        icon={<CheckCircle size={16} aria-hidden />}
        title={ta("admin.refunds.decision.approveTitle", { amount, order })}
        body={
          manual
            ? ta("admin.refunds.decision.manualBody")
            : ta("admin.refunds.decision.approveBody")
        }
        reason={manual ? "required" : "optional"}
        reasonLabel={
          manual ? ta("admin.refunds.decision.upiRef") : ta("admin.common.noteForRecord")
        }
        reasonPlaceholder={manual ? ta("admin.refunds.decision.upiRefPlaceholder") : undefined}
        confirmLabel={
          manual
            ? ta("admin.refunds.decision.manualConfirm")
            : ta("admin.refunds.decision.approveConfirm")
        }
        done={
          manual
            ? ta("admin.refunds.decision.manualDone")
            : ta("admin.refunds.decision.approveDone")
        }
        run={(note) => clientApi.admin.refundDecision({ id, decision: "approve", note })}
      />
    </>
  );
}
