"use client";

/**
 * Reject one or many waiting products. The seller reads the reason, so it says what to fix. Quick reasons
 * (chips) add a ready sentence; staff can add their own words.
 */
import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, useState } from "react";
import { Check } from "@phosphor-icons/react";
import { Button, cn } from "@toumun/ui-web";
import { useBackdropClose } from "@/lib/dialog";

const QUICK = [
  "admin.prod.reject.quick.photos",
  "admin.prod.reject.quick.notAllowed",
  "admin.prod.reject.quick.category",
  "admin.prod.reject.quick.details",
  "admin.prod.reject.quick.price",
  "admin.prod.reject.quick.actualItem",
] as const;

export function RejectDialog({
  open,
  count,
  title,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  open: boolean;
  /** How many products (bulk); 1 for the one in the pane. */
  count: number;
  /** The product's title when rejecting one. */
  title?: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [text, setText] = useState("");
  const [tooShort, setTooShort] = useState(false);
  useBackdropClose(ref);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const quick = QUICK.map((k) => ta(k));
  const has = (s: string) => text.includes(s);
  const toggle = (s: string) => {
    setTooShort(false);
    setText((t) => {
      if (t.includes(s))
        return t
          .replace(s, "")
          .replace(/\s{2,}/g, " ")
          .trim();
      return t.trim() ? `${t.trim()} ${s}` : s;
    });
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-t`}
      aria-describedby={`${id}-b`}
      data-sheet="bottom"
      onClose={() => {
        setText("");
        setTooShort(false);
        onClose();
      }}
      className="max-w-lg m-auto w-[calc(100%-2rem)] rounded-md border border-line bg-surface p-0 text-ink shadow-e2 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none"
    >
      <form
        className="flex flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim().length < 3) {
            setTooShort(true);
            return;
          }
          onSubmit(text.trim());
        }}
      >
        <div className="max-h-[70dvh] overflow-y-auto px-5 pt-5">
          <h2 id={`${id}-t`} className="text-h3 font-semibold break-words">
            {count > 1 || !title
              ? ta("admin.prod.reject.titleMany", { count })
              : ta("admin.prod.reject.titleOne", { title })}
          </h2>
          <p id={`${id}-b`} className="mt-1.5 text-body-sm text-ink-2">
            {ta("admin.prod.reject.body")}
          </p>
          <fieldset className="mt-4">
            <legend className="text-body-sm font-medium">
              {ta("admin.prod.reject.quickLabel")}
            </legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {quick.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={has(s)}
                  onClick={() => toggle(s)}
                  className={cn(
                    "inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full px-3.5 py-2 text-left text-body-sm ring-1 transition-colors ring-inset",
                    has(s)
                      ? "bg-navy-subtle font-medium text-navy ring-navy/30"
                      : "bg-surface text-ink-2 ring-line hover:text-ink hover:ring-control",
                  )}
                >
                  {has(s) ? (
                    <Check size={14} weight="bold" aria-hidden className="shrink-0" />
                  ) : null}
                  <span className="min-w-0">{s}</span>
                </button>
              ))}
            </div>
          </fieldset>
          <div className="mt-4">
            <label htmlFor={`${id}-r`} className="text-body-sm font-medium">
              {ta("admin.prod.reject.reasonLabel")}
            </label>
            <textarea
              id={`${id}-r`}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setTooShort(false);
              }}
              rows={4}
              maxLength={500}
              required
              aria-invalid={tooShort || undefined}
              aria-describedby={`${id}-h`}
              className="mt-1.5 w-full rounded-sm border border-control bg-surface px-3 py-2 text-body placeholder:text-ink-3 hover:border-ink aria-invalid:border-danger"
              placeholder={ta("admin.prod.reject.placeholder")}
            />
            <p
              id={`${id}-h`}
              className={cn(
                "mt-1 text-caption",
                tooShort ? "font-medium text-danger" : "text-ink-3",
              )}
            >
              {tooShort ? ta("admin.prod.reject.tooShort") : ta("admin.prod.reject.hint")}
            </p>
          </div>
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
          <Button variant="ghost" onClick={() => ref.current?.close()}>
            {ta("admin.prod.common.goBack")}
          </Button>
          <Button type="submit" variant="danger" loading={busy}>
            {count > 1
              ? ta("admin.prod.reject.confirmMany", { count })
              : ta("admin.prod.reject.confirm")}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
