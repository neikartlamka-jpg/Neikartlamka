"use client";

import { ta } from "@toumun/i18n/admin";
import Link from "next/link";
import type {
  CommissionCategoryOption,
  CommissionRuleRow,
  CommissionSellerOption,
} from "@toumun/contracts";
import { buttonClass } from "@toumun/ui-web";
import { clientApi } from "@/lib/client-api";
import { ConfirmDialog } from "../confirm-dialog";
import { CommissionRuleForm } from "./rule-form";
import { ruleTarget } from "./shared";

/** Change / End for a rule in use; Withdraw or "Open in approvals" for one waiting. */
export function CommissionRuleActions({
  rule,
  canManage,
  categories,
  sellers,
}: {
  rule: CommissionRuleRow;
  canManage: boolean;
  categories: CommissionCategoryOption[];
  sellers: CommissionSellerOption[];
}) {
  const target = ruleTarget(rule);
  const sr = (t: string) => <span className="sr-only">{t}</span>;

  if (rule.pendingApprovalId) {
    return (
      <div className="flex flex-wrap gap-2">
        {rule.pendingMine && canManage ? (
          <ConfirmDialog
            trigger={{
              label: (
                <>
                  {ta("admin.commission.withdraw")}
                  {sr(` · ${target}`)}
                </>
              ),
              variant: "secondary",
            }}
            title={ta("admin.commission.withdrawTitle")}
            body={ta("admin.commission.withdrawBody")}
            confirmLabel={ta("admin.commission.withdraw")}
            done={ta("admin.commission.withdrawDone")}
            onConfirm={() =>
              clientApi.admin.commission.withdraw({ approvalId: rule.pendingApprovalId! })
            }
          />
        ) : null}
        <Link
          href={`/approvals#a-${rule.pendingApprovalId}`}
          className={buttonClass({ variant: rule.pendingMine ? "ghost" : "secondary" })}
        >
          {ta("admin.commission.openApproval")}
          {sr(` · ${target}`)}
        </Link>
      </div>
    );
  }
  if (!canManage || rule.status !== "active") return null;
  return (
    <div className="flex flex-wrap gap-2">
      <CommissionRuleForm
        categories={categories}
        sellers={sellers}
        rule={rule}
        label={ta("admin.commission.changeLabel", { target })}
      />
      {rule.scope !== "platform" ? (
        <ConfirmDialog
          trigger={{
            label: (
              <>
                {ta("admin.commission.end")}
                {sr(` · ${target}`)}
              </>
            ),
            variant: "ghost",
          }}
          title={ta("admin.commission.endTitle")}
          body={ta("admin.commission.endBody")}
          confirmLabel={ta("admin.commission.submit")}
          reason="required"
          done={ta("admin.commission.endDone")}
          onConfirm={(reason) =>
            clientApi.admin.commission.end({ id: rule.id, endAt: null, reason: reason ?? "" })
          }
        />
      ) : null}
    </div>
  );
}
