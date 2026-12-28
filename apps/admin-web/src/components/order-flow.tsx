"use client";

import { ta } from "@toumun/i18n/admin";
import { useEffect, useState } from "react";
import { Lightning } from "@phosphor-icons/react";
import { cn } from "@toumun/ui-web";
import { clientApi } from "@/lib/client-api";
import { time } from "@/lib/format";
import { ActionButton } from "./action-dialog";

/** Re-renders every 20 seconds so countdowns stay current. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** One deadline of the 1-hour clock with the minutes left, from the server's stored time. */
export function DeadlineClock({ label, at, done }: { label: string; at: string; done?: boolean }) {
  const now = useNow();
  const mins = Math.round((new Date(at).getTime() - now) / 60_000);
  const late = !done && mins <= 0;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium tabular-nums ring-1 ring-inset",
        done
          ? "text-ink-3 ring-line"
          : late
            ? "bg-danger-subtle text-danger ring-danger/30"
            : mins <= 5
              ? "bg-warning-subtle text-warning ring-warning/30"
              : "bg-navy-subtle text-navy ring-navy/20",
      )}
    >
      <Lightning size={12} weight="fill" aria-hidden />
      {label} {time(at)}
      {done
        ? ""
        : ` · ${late ? ta("admin.orders.clock.late", { mins: -mins }) : ta("admin.orders.clock.left", { mins })}`}
    </span>
  );
}

/** Approve or reject a customer's request to cancel after packing, when the shop hasn't. */
export function CancelRequestActions({
  sellerOrderId,
  subOrderNo,
}: {
  sellerOrderId: string;
  subOrderNo: string;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <ActionButton
        size="sm"
        variant="ghost"
        className="text-danger hover:bg-danger-subtle"
        destructive
        label={ta("admin.orders.cancelRequest.approve")}
        title={ta("admin.orders.cancelRequest.approveTitle", { subOrderNo })}
        body={ta("admin.orders.cancelRequest.approveBody")}
        reason="optional"
        reasonLabel={ta("admin.common.note")}
        confirmLabel={ta("admin.orders.cancelRequest.approveConfirm")}
        done={ta("admin.orders.cancelRequest.approveDone", { subOrderNo })}
        run={(note) =>
          clientApi.admin.orderCancelRequestDecision({ sellerOrderId, decision: "approve", note })
        }
      />
      <ActionButton
        size="sm"
        variant="secondary"
        label={ta("admin.orders.cancelRequest.reject")}
        title={ta("admin.orders.cancelRequest.rejectTitle", { subOrderNo })}
        body={ta("admin.orders.cancelRequest.rejectBody")}
        reason="required"
        reasonPlaceholder={ta("admin.orders.cancelRequest.rejectPlaceholder")}
        confirmLabel={ta("admin.orders.cancelRequest.reject")}
        done={ta("admin.orders.cancelRequest.rejectDone", { subOrderNo })}
        run={(note) =>
          clientApi.admin.orderCancelRequestDecision({ sellerOrderId, decision: "reject", note })
        }
      />
    </div>
  );
}
