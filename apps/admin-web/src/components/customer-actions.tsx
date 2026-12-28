"use client";

/**
 * Account actions on a customer's page (phase2plan.md 4.6). Each asks first, says what will happen, stores the
 * reason, and refreshes the page. Blocking needs the customer's name typed back. The API checks permissions again.
 */
import { ta } from "@toumun/i18n/admin";
import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Flask, Money, Prohibit, ShieldCheck, SignOut, FilePlus } from "@phosphor-icons/react";
import { Button, buttonClass } from "@toumun/ui-web";
import { DATA_REQUEST_KINDS, type DataRequestKind } from "@toumun/contracts";
import { clientApi, errorMessage } from "@/lib/client-api";
import { useBackdropClose } from "@/lib/dialog";
import { ConfirmDialog } from "./confirm-dialog";
import { toast } from "./toast";

const api = () => clientApi.admin;

export function CodBlockButton({ id, name, blocked }: { id: string; name: string; blocked: boolean }) {
  return blocked ? (
    <ConfirmDialog
      trigger={{ label: ta("admin.cust.cod.allow"), icon: <Money size={18} aria-hidden /> }}
      title={ta("admin.cust.cod.allowTitle", { name })}
      body={ta("admin.cust.cod.allowBody")}
      confirmLabel={ta("admin.cust.cod.allow")}
      reason="required"
      reasonHint={ta("admin.cust.cod.allowHint")}
      done={ta("admin.cust.cod.allowed")}
      onConfirm={(reason) => api().customer.setCodBlock({ id, blocked: false, reason: reason ?? "" })}
    />
  ) : (
    <ConfirmDialog
      trigger={{ label: ta("admin.cust.cod.block"), icon: <Money size={18} aria-hidden /> }}
      title={ta("admin.cust.cod.blockTitle", { name })}
      body={ta("admin.cust.cod.blockBody")}
      confirmLabel={ta("admin.cust.cod.block")}
      destructive
      reason="required"
      reasonHint={ta("admin.cust.cod.blockHint")}
      done={ta("admin.cust.cod.blocked")}
      onConfirm={(reason) => api().customer.setCodBlock({ id, blocked: true, reason: reason ?? "" })}
      undo={() => api().customer.setCodBlock({ id, blocked: false, reason: ta("admin.cust.undoReason") })}
    />
  );
}

export function BlockAccountButton({
  id,
  name,
  word,
  banned,
}: {
  id: string;
  name: string;
  word: string;
  banned: boolean;
}) {
  return banned ? (
    <ConfirmDialog
      trigger={{ label: ta("admin.cust.block.unblock"), icon: <ShieldCheck size={18} aria-hidden /> }}
      title={ta("admin.cust.block.unblockTitle", { name })}
      body={ta("admin.cust.block.unblockBody")}
      confirmLabel={ta("admin.cust.block.unblock")}
      reason="required"
      done={ta("admin.cust.block.unblocked")}
      onConfirm={(reason) => api().customer.setBlock({ id, blocked: false, reason: reason ?? "" })}
    />
  ) : (
    <ConfirmDialog
      trigger={{
        label: ta("admin.cust.block.block"),
        variant: "danger",
        icon: <Prohibit size={18} aria-hidden />,
      }}
      title={ta("admin.cust.block.blockTitle", { name })}
      body={ta("admin.cust.block.blockBody")}
      confirmLabel={ta("admin.cust.block.block")}
      destructive
      typed={word}
      reason="required"
      reasonHint={ta("admin.cust.block.blockHint")}
      done={ta("admin.cust.block.blocked")}
      onConfirm={(reason) =>
        api().customer.setBlock({ id, blocked: true, reason: reason ?? "", confirm: word })
      }
    />
  );
}

export function SignOutButton({
  id,
  sessionId,
  label,
  compact = false,
}: {
  id: string;
  sessionId?: string;
  label: string;
  compact?: boolean;
}) {
  return (
    <ConfirmDialog
      trigger={{
        label,
        size: compact ? "sm" : "md",
        variant: compact ? "ghost" : "secondary",
        icon: compact ? undefined : <SignOut size={18} aria-hidden />,
      }}
      title={sessionId ? ta("admin.cust.signOut.oneTitle") : ta("admin.cust.signOut.allTitle")}
      body={sessionId ? ta("admin.cust.signOut.oneBody") : ta("admin.cust.signOut.allBody")}
      confirmLabel={label}
      reason="required"
      reasonHint={ta("admin.cust.signOut.hint")}
      done={ta("admin.cust.signOut.done")}
      onConfirm={(reason) => api().customer.revokeSessions({ id, sessionId, reason: reason ?? "" })}
    />
  );
}

export function TestUserButton({ id, isTest }: { id: string; isTest: boolean }) {
  return (
    <ConfirmDialog
      trigger={{
        label: isTest ? ta("admin.cust.test.unmark") : ta("admin.cust.test.mark"),
        icon: <Flask size={18} aria-hidden />,
      }}
      title={isTest ? ta("admin.cust.test.unmarkTitle") : ta("admin.cust.test.markTitle")}
      body={isTest ? ta("admin.cust.test.unmarkBody") : ta("admin.cust.test.markBody")}
      confirmLabel={isTest ? ta("admin.cust.test.unmark") : ta("admin.cust.test.mark")}
      reason="optional"
      done={isTest ? ta("admin.cust.test.unmarked") : ta("admin.cust.test.marked")}
      onConfirm={(reason) => api().customer.setTestUser({ id, isTest: !isTest, reason })}
      undo={() => api().customer.setTestUser({ id, isTest })}
    />
  );
}

const KIND_LABEL: Record<DataRequestKind, string> = {
  export: ta("admin.dr.kind.export"),
  correction: ta("admin.dr.kind.correction"),
  deletion: ta("admin.dr.kind.deletion"),
};
const SOURCES = ["email", "phone", "grievance", "staff"] as const;

/** Logs a data request that arrived by email, phone or letter, then opens it. */
export function NewDataRequestButton({ userId }: { userId: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useBackdropClose(ref);
  const router = useRouter();
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field =
    "mt-1.5 w-full rounded-sm border border-control bg-surface px-3 text-body hover:border-ink";
  return (
    <>
      <button
        type="button"
        className={buttonClass({ variant: "secondary", size: "sm" })}
        onClick={() => ref.current?.showModal()}
      >
        <FilePlus size={16} aria-hidden />
        {ta("admin.cust.dr.new")}
      </button>
      <dialog
        ref={ref}
        aria-labelledby={`${id}-t`}
        data-sheet="bottom"
        onClose={() => setError(null)}
        className="max-w-md m-auto w-[calc(100%-2rem)] rounded-md border border-line bg-surface p-0 text-ink shadow-e2 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none"
      >
        <form
          className="flex flex-col"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const details = String(f.get("details") ?? "").trim();
            if (details.length < 3) return setError(ta("admin.cust.dr.detailsShort"));
            setBusy(true);
            setError(null);
            try {
              const r = await api().dataRequests.create({
                userId,
                kind: f.get("kind") as DataRequestKind,
                source: f.get("source") as (typeof SOURCES)[number],
                details,
              });
              ref.current?.close();
              toast(ta("admin.cust.dr.created"));
              router.push(`/customers/data-requests/${r.id}`);
            } catch (err) {
              setError(errorMessage(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="flex flex-col gap-4 px-5 pt-5">
            <div>
              <h2 id={`${id}-t`} className="text-h3 font-semibold">
                {ta("admin.cust.dr.newTitle")}
              </h2>
              <p className="mt-1.5 text-body-sm text-ink-2">{ta("admin.cust.dr.newBody")}</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-body-sm font-medium">
                {ta("admin.cust.dr.kind")}
                <select name="kind" className={`${field} h-11`} defaultValue="export">
                  {DATA_REQUEST_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABEL[k]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-body-sm font-medium">
                {ta("admin.cust.dr.source")}
                <select name="source" className={`${field} h-11`} defaultValue="email">
                  {SOURCES.map((s) => (
                    <option key={s} value={s}>
                      {ta(`admin.dr.source.${s}`)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="text-body-sm font-medium">
              {ta("admin.cust.dr.details")}
              <textarea
                name="details"
                rows={3}
                maxLength={2000}
                required
                aria-describedby={`${id}-h`}
                className={`${field} py-2`}
              />
              <span id={`${id}-h`} className="mt-1 block text-caption font-normal text-ink-3">
                {ta("admin.cust.dr.detailsHint")}
              </span>
            </label>
            {error ? (
              <p role="alert" className="text-body-sm text-danger">
                {error}
              </p>
            ) : null}
          </div>
          <div className="mt-5 flex justify-end gap-2 border-t border-line px-5 py-3 max-sm:flex-col-reverse max-sm:[&>*]:w-full">
            <Button type="button" variant="secondary" onClick={() => ref.current?.close()}>
              {ta("admin.common.cancel")}
            </Button>
            <Button type="submit" disabled={busy} aria-busy={busy || undefined}>
              {ta("admin.cust.dr.create")}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
