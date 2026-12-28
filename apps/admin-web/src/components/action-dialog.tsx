"use client";

import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, buttonClass, type ButtonVariant } from "@toumun/ui-web";
import { errorMessage } from "@/lib/client-api";
import { toast } from "./toast";

/**
 * A button that asks first, then runs an admin action. Optional reason field (required when
 * `reason` is "required"), the consequence spelled out, a toast on success, and a refresh of the page data.
 */
export function ActionButton({
  label,
  title,
  body,
  confirmLabel,
  variant = "secondary",
  size = "md",
  reason,
  reasonLabel = ta("admin.common.reason"),
  reasonHint,
  reasonPlaceholder,
  done,
  run,
  icon,
  className,
  skipConfirm,
  destructive,
}: {
  label: ReactNode;
  title: string;
  body?: ReactNode;
  confirmLabel: string;
  variant?: ButtonVariant;
  size?: "sm" | "md";
  reason?: "required" | "optional";
  reasonLabel?: string;
  reasonHint?: string;
  reasonPlaceholder?: string;
  /** Toast text after it worked, e.g. "Seller approved". */
  done: string;
  run: (reason: string | undefined) => Promise<unknown>;
  icon?: ReactNode;
  className?: string;
  /** Run straight away (for safe, reversible actions). */
  skipConfirm?: boolean;
  /** Red confirm button (for actions that take something away). */
  destructive?: boolean;
}) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const onClose = () => setError(null);
    d.addEventListener("close", onClose);
    return () => d.removeEventListener("close", onClose);
  }, []);

  async function go(text: string | undefined) {
    setBusy(true);
    setError(null);
    try {
      await run(text);
      ref.current?.close();
      toast(done);
      router.refresh();
    } catch (e) {
      const msg = errorMessage(e);
      if (skipConfirm) toast(msg, "error");
      else setError(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={buttonClass({ variant, size, className })}
        onClick={() => (skipConfirm ? go(undefined) : ref.current?.showModal())}
        disabled={busy}
        aria-busy={busy || undefined}
      >
        {icon}
        {label}
      </button>
      <dialog
        ref={ref}
        aria-labelledby={`${id}-t`}
        className="max-w-md m-auto w-[calc(100%-2rem)] rounded-md border border-line bg-surface p-0 text-ink shadow-e2"
      >
        <form
          method="dialog"
          className="flex flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            const text = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
            if (reason === "required" && text.length < 3) {
              setError(ta("admin.common.reasonTooShort"));
              return;
            }
            void go(text || undefined);
          }}
        >
          <div className="px-5 pt-5">
            <h2 id={`${id}-t`} className="text-h3 font-semibold">
              {title}
            </h2>
            {body ? <div className="mt-1.5 text-body-sm text-ink-2">{body}</div> : null}
            {reason ? (
              <div className="mt-4 flex flex-col gap-1.5">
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
                  placeholder={reasonPlaceholder}
                  aria-describedby={reasonHint ? `${id}-h` : undefined}
                  className="w-full rounded-sm border border-control bg-surface px-3 py-2 text-body-sm placeholder:text-ink-3 hover:border-ink"
                />
                {reasonHint ? (
                  <p id={`${id}-h`} className="text-caption text-ink-3">
                    {reasonHint}
                  </p>
                ) : null}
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
          <div className="bg-head mt-5 flex justify-end gap-2 border-t border-line px-5 py-3">
            {/* "Go back", never "Cancel": the confirm button is often "Cancel order" itself. */}
            <Button variant="ghost" size="sm" onClick={() => ref.current?.close()}>
              {ta("admin.common.goBack")}
            </Button>
            <Button
              type="submit"
              size="sm"
              variant={destructive || variant === "danger" ? "danger" : "primary"}
              loading={busy}
            >
              {confirmLabel}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
