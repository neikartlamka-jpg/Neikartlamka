"use client";

import { ta, type AdminKey } from "@toumun/i18n/admin";
import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { TicketStatus } from "@toumun/contracts";
import { Button } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ActionButton } from "./action-dialog";
import { toast } from "./toast";

/** Same flow the API enforces: open → acknowledged → resolved → closed, with reopening. */
const NEXT: Record<TicketStatus, TicketStatus[]> = {
  open: ["acknowledged", "resolved", "closed"],
  acknowledged: ["resolved", "closed", "open"],
  resolved: ["closed", "open"],
  closed: ["open"],
};
const VERB: Record<TicketStatus, string> = {
  open: ta("admin.support.verb.open"),
  acknowledged: ta("admin.support.verb.acknowledged"),
  resolved: ta("admin.support.verb.resolved"),
  closed: ta("admin.support.verb.closed"),
};
const DONE = {
  open: "admin.support.done.open",
  acknowledged: "admin.support.done.acknowledged",
  resolved: "admin.support.done.resolved",
  closed: "admin.support.done.closed",
} as const satisfies Record<TicketStatus, AdminKey>;

/** Status buttons for one ticket. Each can carry an optional reply that the customer sees. */
export function TicketStatusActions({
  id,
  ticketNo,
  status,
}: {
  id: string;
  ticketNo: string;
  status: TicketStatus;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {NEXT[status].map((to, i) => {
        const danger = to === "closed";
        return (
          <ActionButton
            key={to}
            size="sm"
            variant={i === 0 && !danger ? "primary" : danger ? "ghost" : "secondary"}
            className={danger ? "text-danger hover:bg-danger-subtle" : undefined}
            label={VERB[to]}
            title={ta("admin.support.statusTitle", { action: VERB[to], ticketNo })}
            body={to === "open" ? ta("admin.support.reopenBody") : ta("admin.support.statusBody")}
            reason="optional"
            reasonLabel={ta("admin.support.replyToCustomer")}
            reasonHint={ta("admin.support.statusHint")}
            reasonPlaceholder={
              to === "resolved" ? ta("admin.support.resolvedPlaceholder") : undefined
            }
            confirmLabel={VERB[to]}
            done={ta(DONE[to], { ticketNo })}
            run={(message) => clientApi.admin.supportTicketUpdate({ id, status: to, message })}
          />
        );
      })}
    </div>
  );
}

/** Reply to the customer, or leave a note only staff can see. */
export function TicketReplyForm({ id, closed }: { id: string; closed: boolean }) {
  const router = useRouter();
  const uid = useId();
  const [body, setBody] = useState("");
  const [internal, setInternal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const message = body.trim();
    if (message.length < 2) {
      setError(ta("admin.support.writeFirst"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await clientApi.admin.supportTicketUpdate({ id, message, internal });
      setBody("");
      toast(internal ? ta("admin.support.noteAdded") : ta("admin.support.replySent"));
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${uid}-m`} className="text-body-sm font-medium text-ink">
          {internal ? ta("admin.support.internalNote") : ta("admin.support.replyToCustomer")}
        </label>
        <textarea
          id={`${uid}-m`}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={4}
          maxLength={2000}
          placeholder={
            internal ? ta("admin.support.notePlaceholder") : ta("admin.support.replyPlaceholder")
          }
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${uid}-e` : undefined}
          className={
            internal
              ? "w-full rounded-sm border border-warning/40 bg-warning-subtle/40 px-3 py-2 text-body-sm placeholder:text-ink-3 hover:border-warning"
              : "w-full rounded-sm border border-control bg-surface px-3 py-2 text-body-sm placeholder:text-ink-3 hover:border-ink"
          }
        />
        {closed && !internal ? (
          <p className="text-caption text-ink-3">{ta("admin.support.closedHint")}</p>
        ) : null}
      </div>
      {error ? (
        <p
          id={`${uid}-e`}
          role="alert"
          className="rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger"
        >
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="inline-flex items-center gap-2 text-body-sm text-ink-2">
          <input
            type="checkbox"
            checked={internal}
            onChange={(e) => setInternal(e.target.checked)}
            className="size-4 accent-navy"
          />
          {ta("admin.support.internalToggle")}
        </label>
        <Button type="submit" size="sm" loading={busy}>
          {internal ? ta("admin.support.addNote") : ta("admin.support.sendReply")}
        </Button>
      </div>
    </form>
  );
}
