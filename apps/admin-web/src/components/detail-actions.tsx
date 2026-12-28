"use client";

/** Phones: a bar at the bottom with the primary action, and the rest in a bottom sheet (used by DetailLayout). */
import { useBackdropClose } from "@/lib/dialog";
import { ta } from "@toumun/i18n/admin";
import { useRef, type ReactNode } from "react";
import { DotsThree, X } from "@phosphor-icons/react";

export function ActionsSheet({ primary, more }: { primary?: ReactNode; more?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useBackdropClose(ref);
  return (
    <div className="backdrop-blur-sm fixed inset-x-0 bottom-0 z-30 flex items-center gap-2 border-t border-line bg-surface/95 px-4 py-2.5 sm:hidden [&_button]:min-h-11">
      {more ? (
        <button
          type="button"
          onClick={() => ref.current?.showModal()}
          aria-haspopup="dialog"
          className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-sm border border-control px-3 text-body font-medium text-ink hover:bg-sunken"
        >
          <DotsThree size={20} weight="bold" aria-hidden />
          {primary ? (
            <span className="sr-only">{ta("admin.detail.moreActions")}</span>
          ) : (
            ta("admin.detail.actions")
          )}
        </button>
      ) : null}
      {primary ? (
        <div className="flex min-w-0 flex-1 [&>*]:w-full [&>*]:flex-1">{primary}</div>
      ) : null}
      {more ? (
        <dialog
          ref={ref}
          data-sheet="bottom"
          aria-label={ta("admin.detail.actions")}
          className="mx-0 mt-auto mb-0 w-full max-w-none rounded-t-md border-t border-line bg-surface p-0 text-ink"
        >
          <div className="flex items-center justify-between border-b border-line px-4 py-2">
            <h2 className="text-body font-semibold">{ta("admin.detail.actions")}</h2>
            <button
              type="button"
              onClick={() => ref.current?.close()}
              className="-mr-2 inline-flex size-11 items-center justify-center rounded-sm text-ink-2 hover:bg-sunken"
              aria-label={ta("admin.media.close")}
            >
              <X size={18} aria-hidden />
            </button>
          </div>
          <div className="flex flex-col gap-2 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] [&_button]:w-full [&_button]:justify-center [&>*]:w-full">
            {more}
          </div>
        </dialog>
      ) : null}
    </div>
  );
}
