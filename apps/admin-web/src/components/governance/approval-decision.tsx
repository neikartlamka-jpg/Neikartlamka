"use client";

import { ta } from "@toumun/i18n/admin";
import { Check, X } from "@phosphor-icons/react";
import { clientApi } from "@/lib/client-api";
import { ConfirmDialog } from "../confirm-dialog";

/** Approve (note optional) or reject (reason required) one request. The API refuses the person who asked. */
export function ApprovalDecision({ id, summary }: { id: string; summary: string }) {
  const sr = <span className="sr-only">: {summary}</span>;
  return (
    <div className="flex flex-wrap gap-2 max-sm:[&>button]:flex-1">
      <ConfirmDialog
        trigger={{
          label: (
            <>
              {ta("admin.approvals.reject")}
              {sr}
            </>
          ),
          variant: "secondary",
          icon: <X size={16} aria-hidden />,
        }}
        title={ta("admin.approvals.rejectTitle")}
        body={ta("admin.approvals.rejectBody")}
        confirmLabel={ta("admin.approvals.reject")}
        destructive
        reason="required"
        reasonLabel={ta("admin.approvals.rejectReason")}
        done={ta("admin.approvals.rejectDone")}
        onConfirm={(note) =>
          clientApi.admin.approvals.decide({ id, decision: "reject", note: note ?? "" })
        }
      />
      <ConfirmDialog
        trigger={{
          label: (
            <>
              {ta("admin.approvals.approve")}
              {sr}
            </>
          ),
          variant: "primary",
          icon: <Check size={16} weight="bold" aria-hidden />,
        }}
        title={ta("admin.approvals.approveTitle")}
        body={ta("admin.approvals.approveBody", { summary })}
        confirmLabel={ta("admin.approvals.approve")}
        reason="optional"
        reasonLabel={ta("admin.approvals.noteLabel")}
        done={ta("admin.approvals.approveDone")}
        onConfirm={(note) =>
          clientApi.admin.approvals.decide({ id, decision: "approve", note: note ?? "" })
        }
      />
    </div>
  );
}
