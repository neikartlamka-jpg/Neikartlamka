"use client";

/**
 * Ask first, say what will happen, then run (phase2plan.md 2: destructive actions). Optional required reason
 * (stored with the action) and typed confirmation for irreversible ones ("type the seller's name to suspend").
 *
 *   <ConfirmDialog
 *     trigger={{ label: "Suspend seller", variant: "danger" }}
 *     title="Suspend Lamka Fresh?"
 *     body="The shop disappears from the store and can't take orders until you reactivate it."
 *     confirmLabel="Suspend seller"
 *     destructive
 *     typed="Lamka Fresh"
 *     reason="required"
 *     done="Seller suspended"
 *     onConfirm={async (reason) => api.admin.sellerAction({ id, action: "suspend", note: reason })}
 *     undo={async () => api.admin.sellerAction({ id, action: "reactivate" })}   // optional: "Undo" toast
 *   />
 *
 * Controlled use (open from a menu or a bulk bar): pass `open` + `onOpenChange` and no `trigger`.
 * After success it toasts `done` and refreshes the page data. Errors stay in the dialog.
 */
import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, buttonClass, type ButtonVariant } from "@toumun/ui-web";
import { errorMessage } from "@/lib/client-api";
import { rich } from "@/lib/rich";
import { toast } from "./toast";
import { undoToast } from "./undo-toast";

export interface ConfirmDialogProps {
  trigger?: {
    label: ReactNode;
    variant?: ButtonVariant;
    size?: "sm" | "md";
    icon?: ReactNode;
    className?: string;
  };
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  title: string;
  body?: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  /** The words staff must type to confirm (e.g. the shop name). */
  typed?: string;
  reason?: "required" | "optional";
  reasonLabel?: string;
  reasonHint?: string;
  /** Adds "This can't be undone." under the body. */
  irreversible?: boolean;
  /** Toast after it worked, e.g. "Seller suspended". */
  done?: string;
  onConfirm: (reason: string | undefined) => Promise<unknown>;
  /** When given, the toast offers "Undo" for a few seconds. */
  undo?: () => Promise<unknown>;
  /** Refresh server data after success (default true). */
  refresh?: boolean;
}

export function ConfirmDialog({
  trigger,
  open: openProp,
  onOpenChange,
  title,
  body,
  confirmLabel,
  destructive,
  typed,
  reason,
  reasonLabel = ta("admin.common.reason"),
  reasonHint,
  irreversible,
  done,
  onConfirm,
  undo,
  refresh = true,
}: ConfirmDialogProps) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");

  useEffect(() => {
    const d = ref.current;
    if (!d || openProp === undefined) return;
    if (openProp && !d.open) d.showModal();
    if (!openProp && d.open) d.close();
  }, [openProp]);

  const close = () => ref.current?.close();
  const typedOk = !typed || text.trim() === typed.trim();

  return (
    <>
      {trigger ? (
        <button
          type="button"
          className={buttonClass({
            variant: trigger.variant ?? "secondary",
            size: trigger.size ?? "md",
            className: trigger.className,
          })}
          onClick={() => {
            ref.current?.showModal();
            onOpenChange?.(true);
          }}
        >
          {trigger.icon}
          {trigger.label}
        </button>
      ) : null}
      <dialog
        ref={ref}
        aria-labelledby={`${id}-t`}
        aria-describedby={body ? `${id}-b` : undefined}
        data-sheet="bottom"
        onClose={() => {
          setError(null);
          setText("");
          onOpenChange?.(false);
        }}
        className="max-w-md m-auto w-[calc(100%-2rem)] rounded-md border border-line bg-surface p-0 text-ink shadow-e2 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none"
      >
        <form
          className="flex flex-col"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
            if (reason === "required" && r.length < 3)
              return setError(ta("admin.common.reasonTooShort"));
            if (!typedOk) return setError(ta("admin.confirm.typeMismatch", { word: typed ?? "" }));
            setBusy(true);
            setError(null);
            try {
              await onConfirm(r || undefined);
              close();
              if (done) {
                if (undo)
                  undoToast(done, async () => {
                    await undo();
                    if (refresh) router.refresh();
                  });
                else toast(done);
              }
              if (refresh) router.refresh();
            } catch (err) {
              setError(errorMessage(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="px-5 pt-5">
            <h2 id={`${id}-t`} className="text-h3 font-semibold">
              {title}
            </h2>
            {body || irreversible ? (
              <div id={`${id}-b`} className="mt-1.5 text-body-sm text-ink-2">
                {body}
                {irreversible ? (
                  <p className="mt-1.5 font-medium text-danger">{ta("admin.confirm.cannotUndo")}</p>
                ) : null}
              </div>
            ) : null}
            {reason ? (
              <div className="mt-4">
                <label htmlFor={`${id}-r`} className="text-body-sm font-medium">
                  {reasonLabel}
                  {reason === "optional" ? (
                    <span className="font-normal text-ink-3"> {ta("admin.common.optional")}</span>
                  ) : null}
                </label>
                <textarea
                  id={`${id}-r`}
                  name="reason"
                  rows={3}
                  maxLength={500}
                  required={reason === "required"}
                  aria-describedby={reasonHint ? `${id}-rh` : undefined}
                  className="mt-1.5 w-full rounded-sm border border-control bg-surface px-3 py-2 text-body placeholder:text-ink-3 hover:border-ink"
                />
                {reasonHint ? (
                  <p id={`${id}-rh`} className="mt-1 text-caption text-ink-3">
                    {reasonHint}
                  </p>
                ) : null}
              </div>
            ) : null}
            {typed ? (
              <div className="mt-4">
                <label htmlFor={`${id}-c`} className="text-body-sm font-medium">
                  {rich(ta("admin.confirm.typeToConfirm"), {
                    word: (
                      <span className="font-mono rounded-xs bg-sunken px-1.5 py-0.5 text-body-sm break-all text-ink">
                        {typed}
                      </span>
                    ),
                  })}
                </label>
                <input
                  id={`${id}-c`}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  className="mt-1.5 h-11 w-full rounded-sm border border-control bg-surface px-3 text-body hover:border-ink"
                />
              </div>
            ) : null}
            {error ? (
              <p
                role="alert"
                className="mt-3 rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger"
              >
                {error}
              </p>
            ) : null}
          </div>
          <div className="bg-head mt-5 flex flex-col-reverse gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">
            <Button variant="ghost" onClick={close}>
              {ta("admin.common.goBack")}
            </Button>
            <Button
              type="submit"
              variant={destructive ? "danger" : "primary"}
              loading={busy}
              disabled={!typedOk}
            >
              {confirmLabel}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
