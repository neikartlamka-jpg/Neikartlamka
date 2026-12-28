"use client";

/**
 * Polaris-style save bar: appears at the bottom when a form has unsaved edits, with Discard and Save. Warns
 * before leaving the page with unsaved edits.
 *
 * Easiest: point it at a form. It watches the form's fields, Save submits the form (your onSubmit runs as
 * usual), Discard resets it.
 *   <form id="cod-form" onSubmit={save}>…</form>
 *   <SaveBar form="cod-form" saving={busy} savedKey={savedAt} />   // set savedAt after a successful save
 *
 * Or control it yourself:
 *   <SaveBar dirty={changed} saving={busy} onSave={save} onDiscard={reset} />
 */
import { ta } from "@toumun/i18n/admin";
import { useCallback, useEffect, useRef, useState } from "react";
import { WarningCircle } from "@phosphor-icons/react";
import { Button } from "@toumun/ui-web";

const snapshot = (f: HTMLFormElement) =>
  JSON.stringify(
    [...new FormData(f).entries()].map(([k, v]) => [k, typeof v === "string" ? v : v.name]),
  );

export function SaveBar({
  form,
  dirty: dirtyProp,
  saving = false,
  onSave,
  onDiscard,
  message = ta("admin.savebar.unsaved"),
  saveLabel = ta("admin.savebar.save"),
  savedKey,
}: {
  /** Change this after a successful save (a counter or the saved time): the bar hides until the next edit. */
  savedKey?: string | number;
  /** id of the form to watch. */
  form?: string;
  dirty?: boolean;
  saving?: boolean;
  onSave?: () => void;
  onDiscard?: () => void;
  message?: string;
  saveLabel?: string;
}) {
  const [formDirty, setFormDirty] = useState(false);
  const baseline = useRef<string | null>(null);
  const dirty = dirtyProp ?? formDirty;

  const el = useCallback(
    () => (form ? (document.getElementById(form) as HTMLFormElement | null) : null),
    [form],
  );

  // Watch the form: dirty when its fields differ from how they loaded (or were last saved).
  useEffect(() => {
    const f = el();
    if (!f) return;
    baseline.current = snapshot(f);
    const check = () => setFormDirty(snapshot(f) !== baseline.current);
    const onReset = () => requestAnimationFrame(check);
    f.addEventListener("input", check);
    f.addEventListener("change", check);
    f.addEventListener("reset", onReset);
    return () => {
      f.removeEventListener("input", check);
      f.removeEventListener("change", check);
      f.removeEventListener("reset", onReset);
    };
  }, [el]);

  // After a successful save (savedKey changes), the current values become the new baseline.
  useEffect(() => {
    const f = el();
    if (!f || savedKey === undefined) return;
    baseline.current = snapshot(f);
    // Re-run the form's own dirty check against the new baseline.
    f.dispatchEvent(new Event("input", { bubbles: true }));
  }, [savedKey, el]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  if (!dirty) return null;
  return (
    <div
      role="region"
      aria-label={message}
      className="toast-motion fixed inset-x-0 bottom-0 z-40 border-t border-line bg-ink text-white shadow-e3 lg:left-72"
    >
      <div className="mx-auto flex max-w-[100rem] flex-wrap items-center gap-3 px-4 py-3 md:px-6 xl:px-8">
        <p
          className="flex min-w-0 flex-1 items-center gap-2 text-body-sm font-medium"
          role="status"
        >
          <WarningCircle size={18} aria-hidden className="shrink-0 text-white/80" />
          {message}
        </p>
        <div className="flex shrink-0 gap-2">
          <Button
            variant="ghost"
            className="text-white hover:bg-white/10 hover:text-white"
            disabled={saving}
            onClick={() => {
              if (onDiscard) onDiscard();
              else el()?.reset();
            }}
          >
            {ta("admin.savebar.discard")}
          </Button>
          <Button
            className="bg-white text-ink hover:bg-white/90"
            loading={saving}
            onClick={() => {
              if (onSave) onSave();
              else el()?.requestSubmit();
            }}
          >
            {saveLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
