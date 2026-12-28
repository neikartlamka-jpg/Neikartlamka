"use client";

import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, type FormEvent, type ReactNode } from "react";
import { Button, cn } from "@toumun/ui-web";

/**
 * A modal form for the inventory pages (new adjustment, supplier, place, start a count). A bottom sheet on phones,
 * a centred card from sm. Esc or "Cancel" closes it; clicks outside don't (so typed numbers are never lost).
 * Errors stay in the dialog, read out with role="alert".
 */
export function FormDialog({
  open,
  onClose,
  title,
  description,
  submitLabel,
  busy = false,
  error,
  onSubmit,
  children,
  wide = false,
  destructive = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  submitLabel: string;
  busy?: boolean;
  error?: string | null;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  children: ReactNode;
  wide?: boolean;
  destructive?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-t`}
      aria-describedby={description ? `${id}-d` : undefined}
      data-sheet="bottom"
      onClose={onClose}
      className={cn(
        "m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-hidden rounded-md border border-line bg-surface p-0 text-ink shadow-e2 max-sm:mb-0 max-sm:max-h-[92dvh] max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none",
        wide ? "max-w-2xl" : "max-w-lg",
      )}
    >
      {open ? (
        <form
          className="flex max-h-[inherit] flex-col"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(e);
          }}
        >
          <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pt-5 pb-1">
            <h2 id={`${id}-t`} className="text-h3 font-semibold">
              {title}
            </h2>
            {description ? (
              <p id={`${id}-d`} className="mt-1 text-body-sm text-ink-2">
                {description}
              </p>
            ) : null}
            <div className="mt-4 flex flex-col gap-4">{children}</div>
            {error ? (
              <p
                role="alert"
                className="mt-4 rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger"
              >
                {error}
              </p>
            ) : null}
          </div>
          <div className="bg-head mt-4 flex shrink-0 flex-col-reverse gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">
            <Button variant="ghost" onClick={() => ref.current?.close()}>
              {ta("admin.inventory.common.cancel")}
            </Button>
            <Button type="submit" variant={destructive ? "danger" : "primary"} loading={busy}>
              {submitLabel}
            </Button>
          </div>
        </form>
      ) : null}
    </dialog>
  );
}
