"use client";

/**
 * "Request changes" and "Reject" for a seller application. Staff tick ready-made reasons (SELLER_CHANGE_REASONS)
 * and may add a note; the preview shows word for word what the seller will read (app, email and SMS). At least
 * one reason or a note is needed, so the seller always knows what to do next.
 */
import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, useState } from "react";
import { ChatCircleText } from "@phosphor-icons/react";
import {
  SELLER_CHANGE_REASON_CODES,
  SELLER_CHANGE_REASONS,
  type SellerChangeReason,
} from "@toumun/contracts";
import { Button, cn } from "@toumun/ui-web";
import { useBackdropClose } from "@/lib/dialog";

export type SellerDecision = "request_changes" | "reject";

export function SellerDecisionDialog({
  open,
  decision,
  shop,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  open: boolean;
  decision: SellerDecision;
  shop: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (reasons: SellerChangeReason[], note: string | undefined) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [picked, setPicked] = useState<SellerChangeReason[]>([]);
  const [note, setNote] = useState("");
  const [empty, setEmpty] = useState(false);
  useBackdropClose(ref);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const reject = decision === "reject";
  const toggle = (code: SellerChangeReason) => {
    setEmpty(false);
    setPicked((p) => (p.includes(code) ? p.filter((c) => c !== code) : [...p, code]));
  };
  // Keep the seller's list in the catalogue order, whatever order they were ticked in.
  const ordered = SELLER_CHANGE_REASON_CODES.filter((c) => picked.includes(c));
  const trimmed = note.trim();
  // Exactly what the API sends the seller: the picked reasons' texts, then the note, one after another.
  const message = [...ordered.map((c) => SELLER_CHANGE_REASONS[c].text), trimmed]
    .filter(Boolean)
    .join(" ");

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-t`}
      aria-describedby={`${id}-b`}
      data-sheet="bottom"
      onClose={() => {
        setPicked([]);
        setNote("");
        setEmpty(false);
        onClose();
      }}
      className="max-w-2xl m-auto w-[calc(100%-2rem)] rounded-md border border-line bg-surface p-0 text-ink shadow-e2 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none"
    >
      <form
        className="flex max-h-[90dvh] flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ordered.length && trimmed.length < 3) {
            setEmpty(true);
            return;
          }
          onSubmit(ordered, trimmed || undefined);
        }}
      >
        <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pt-5">
          <h2 id={`${id}-t`} className="text-h3 font-semibold break-words">
            {reject
              ? ta("admin.sel.decide.rejectTitle", { shop })
              : ta("admin.sel.decide.changesTitle", { shop })}
          </h2>
          <p id={`${id}-b`} className="mt-1.5 text-body-sm text-ink-2">
            {reject ? ta("admin.sel.decide.rejectBody") : ta("admin.sel.decide.changesBody")}
          </p>

          <fieldset className="mt-4 min-w-0" aria-describedby={empty ? `${id}-e` : undefined}>
            <legend className="text-body-sm font-medium">
              {reject ? ta("admin.sel.decide.reasonsReject") : ta("admin.sel.decide.reasons")}
            </legend>
            <ul className="mt-2 grid gap-1 sm:grid-cols-2">
              {SELLER_CHANGE_REASON_CODES.map((code) => (
                <li key={code} className="min-w-0">
                  <label
                    className={cn(
                      "flex min-h-11 cursor-pointer items-start gap-2.5 rounded-sm border px-3 py-2.5 text-body-sm",
                      picked.includes(code)
                        ? "border-navy/40 bg-navy-subtle/60 text-ink"
                        : "border-line hover:border-control",
                    )}
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 size-[1.125rem] shrink-0 cursor-pointer rounded-xs accent-navy"
                      checked={picked.includes(code)}
                      onChange={() => toggle(code)}
                    />
                    <span className="min-w-0 break-words">{SELLER_CHANGE_REASONS[code].label}</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>

          <div className="mt-4">
            <label htmlFor={`${id}-n`} className="text-body-sm font-medium">
              {ta("admin.sel.decide.note")}{" "}
              <span className="font-normal text-ink-3">{ta("admin.common.optional")}</span>
            </label>
            <textarea
              id={`${id}-n`}
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                setEmpty(false);
              }}
              rows={3}
              maxLength={500}
              aria-describedby={`${id}-nh`}
              placeholder={ta("admin.sel.decide.notePlaceholder")}
              className="mt-1.5 w-full rounded-sm border border-control bg-surface px-3 py-2 text-body placeholder:text-ink-3 hover:border-ink"
            />
            <p id={`${id}-nh`} className="mt-1 text-caption text-ink-3">
              {ta("admin.sel.decide.noteHint")}
            </p>
          </div>

          <section
            aria-labelledby={`${id}-p`}
            className="mt-4 rounded-md border border-line bg-sunken/60 p-4"
          >
            <h3
              id={`${id}-p`}
              className="flex items-center gap-1.5 text-body-sm font-semibold text-ink"
            >
              <ChatCircleText size={16} aria-hidden />
              {ta("admin.sel.decide.preview", { shop })}
            </h3>
            {message ? (
              <blockquote className="mt-2 border-l-2 border-navy/40 pl-3 text-body-sm break-words whitespace-pre-line text-ink">
                {message}
              </blockquote>
            ) : (
              <p className="mt-1 text-caption text-ink-3">{ta("admin.sel.decide.previewEmpty")}</p>
            )}
          </section>

          {empty ? (
            <p
              id={`${id}-e`}
              role="alert"
              className="mt-3 rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger"
            >
              {ta("admin.sel.decide.needReason")}
            </p>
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
        <div className="bg-head mt-5 flex flex-col-reverse gap-2 border-t border-line px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={() => ref.current?.close()}>
            {ta("admin.common.goBack")}
          </Button>
          <Button type="submit" variant={reject ? "danger" : "primary"} loading={busy}>
            {reject ? ta("admin.sel.decide.rejectConfirm") : ta("admin.sel.decide.changesConfirm")}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
