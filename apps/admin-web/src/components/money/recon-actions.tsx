"use client";

import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowsClockwise } from "@phosphor-icons/react";
import { Button } from "@toumun/ui-web";
import { ActionButton } from "@/components/action-dialog";
import { toast } from "@/components/toast";
import { clientApi, errorMessage } from "@/lib/client-api";

/** Runs the reconciliation check now (same as the hourly job) and says what it found. */
export function CheckNowButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="secondary"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const r = await clientApi.admin.money.runReconciliation({});
          toast(
            ta("admin.money.recon.checkDone", {
              checked: r.checked,
              found: r.found,
              cleared: r.cleared,
            }),
          );
          router.refresh();
        } catch (e) {
          toast(errorMessage(e), "error");
        } finally {
          setBusy(false);
        }
      }}
    >
      <ArrowsClockwise size={18} aria-hidden />
      {ta("admin.money.recon.check")}
    </Button>
  );
}

/** Resolve or ignore an open difference, with a note kept on the item and in the audit log. */
export function ResolveButtons({ id }: { id: string }) {
  return (
    <span className="flex flex-wrap gap-2">
      <ActionButton
        label={ta("admin.money.recon.resolve")}
        size="sm"
        title={ta("admin.money.recon.resolveTitle")}
        body={ta("admin.money.recon.resolveBody")}
        confirmLabel={ta("admin.money.recon.resolve")}
        reason="required"
        reasonLabel={ta("admin.money.recon.note")}
        done={ta("admin.money.recon.resolveDone")}
        run={(note) =>
          clientApi.admin.money.resolveReconciliation({ id, status: "resolved", note: note ?? "" })
        }
      />
      <ActionButton
        label={ta("admin.money.recon.ignore")}
        size="sm"
        variant="ghost"
        title={ta("admin.money.recon.ignoreTitle")}
        body={ta("admin.money.recon.ignoreBody")}
        confirmLabel={ta("admin.money.recon.ignore")}
        reason="required"
        reasonLabel={ta("admin.money.recon.note")}
        done={ta("admin.money.recon.ignoreDone")}
        run={(note) =>
          clientApi.admin.money.resolveReconciliation({ id, status: "ignored", note: note ?? "" })
        }
      />
    </span>
  );
}
