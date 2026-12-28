"use client";

/**
 * "Publish version N" for a policy page: a change note (kept with the version), "Ask everyone to accept again"
 * for pages people agree to, and typing the page's name for the Terms. Sends the version the editor saw
 * (`expectedVersion`), so two people can't publish over each other.
 */
import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, useState } from "react";
import type { AdminPageDetail } from "@toumun/contracts";
import { Button } from "@toumun/ui-web";
import { FieldHint } from "@/components/field-hint";
import { clientApi, errorMessage } from "@/lib/client-api";
import { rich } from "@/lib/rich";

export function PagePublishDialog({
  page,
  open,
  onClose,
  onPublished,
}: {
  page: AdminPageDetail;
  open: boolean;
  onClose: () => void;
  onPublished: (p: AdminPageDetail) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [note, setNote] = useState("");
  const [reaccept, setReaccept] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isTerms = page.slug === "terms";
  const next = page.publishedAt ? page.version + 1 : Math.max(1, page.version);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const typedOk = !isTerms || typed.trim() === page.title.trim();

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-t`}
      aria-describedby={`${id}-b`}
      data-sheet="bottom"
      onClose={() => {
        setError(null);
        setTyped("");
        onClose();
      }}
      className="max-w-lg m-auto w-[calc(100%-2rem)] rounded-md border border-line bg-surface p-0 text-ink shadow-e2 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none"
    >
      <form
        noValidate
        className="flex max-h-[calc(100dvh-2rem)] flex-col"
        onSubmit={async (e) => {
          e.preventDefault();
          const changeNote = note.trim();
          if (changeNote.length < 3) return setError(ta("admin.pages.publish.noteMissing"));
          if (!typedOk) return setError(ta("admin.confirm.typeMismatch", { word: page.title }));
          setBusy(true);
          setError(null);
          try {
            const p = await clientApi.admin.pagePublish({
              id: page.id,
              // The version this editor loaded: the API refuses if someone published since.
              expectedVersion: Math.max(1, page.version),
              changeNote,
              requiresReaccept: page.acceptable && reaccept,
            });
            setNote("");
            setReaccept(false);
            ref.current?.close();
            onPublished(p);
          } catch (err) {
            setError(errorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="min-h-0 overflow-y-auto px-5 pt-5">
          <h2 id={`${id}-t`} className="text-h3 font-semibold break-words">
            {ta("admin.pages.publish.title", { title: page.title, version: next })}
          </h2>
          <div id={`${id}-b`} className="mt-1.5 flex flex-col gap-1.5 text-body-sm text-ink-2">
            <p>{ta("admin.pages.publish.body")}</p>
            {!page.inForce ? (
              <p className="font-medium text-ink">{ta("admin.pages.publish.inForceNow")}</p>
            ) : null}
          </div>

          <div className="mt-4">
            <label htmlFor={`${id}-n`} className="text-body-sm font-medium">
              {ta("admin.pages.publish.note")}
            </label>
            <textarea
              id={`${id}-n`}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              maxLength={500}
              required
              aria-describedby={`${id}-nh`}
              className="mt-1.5 w-full rounded-sm border border-control bg-surface px-3 py-2 text-body placeholder:text-ink-3 hover:border-ink"
            />
            <FieldHint id={`${id}-nh`}>{ta("admin.pages.publish.noteHint")}</FieldHint>
          </div>

          {page.acceptable ? (
            <div className="bg-head mt-4 flex items-start gap-3 rounded-sm border border-line p-3">
              <input
                id={`${id}-r`}
                type="checkbox"
                checked={reaccept}
                onChange={(e) => setReaccept(e.target.checked)}
                aria-describedby={`${id}-rh`}
                className="mt-0.5 size-5 shrink-0 accent-navy"
              />
              <div className="min-w-0">
                <label htmlFor={`${id}-r`} className="text-body-sm font-medium">
                  {ta("admin.pages.publish.reaccept")}
                </label>
                <p id={`${id}-rh`} className="mt-0.5 text-caption text-ink-3">
                  {ta("admin.pages.publish.reacceptHint")}
                </p>
              </div>
            </div>
          ) : null}

          {isTerms ? (
            <div className="mt-4">
              <label htmlFor={`${id}-c`} className="text-body-sm font-medium">
                {rich(ta("admin.confirm.typeToConfirm"), {
                  word: (
                    <span className="font-mono rounded-xs bg-sunken px-1.5 py-0.5 text-body-sm break-all text-ink">
                      {page.title}
                    </span>
                  ),
                })}
              </label>
              <input
                id={`${id}-c`}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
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
        <div className="bg-head mt-5 flex shrink-0 flex-col-reverse gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={() => ref.current?.close()}>
            {ta("admin.common.goBack")}
          </Button>
          <Button type="submit" loading={busy} disabled={!typedOk}>
            {ta("admin.pages.publish.confirm", { version: next })}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
