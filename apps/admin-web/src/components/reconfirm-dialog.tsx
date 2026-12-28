"use client";

import { ta } from "@toumun/i18n/admin";
import { Button } from "@toumun/ui-web";
import { ShieldCheck } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState } from "react";
import { API_URL } from "@/lib/client-api";
import { RECONFIRM_EVENT, setReconfirmReady, type ReconfirmRequest } from "@/lib/reconfirm";

/**
 * Asks for a fresh authenticator code when the API wants the second step again (lib/reconfirm.ts). Mounted once in
 * the root layout. Cancel ("Go back") leaves the action undone and its screen shows the API's message.
 */
export function ReconfirmDialog() {
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef<ReconfirmRequest | null>(null);
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const open = (e: Event) => {
      pending.current = (e as CustomEvent<ReconfirmRequest>).detail;
      setError(null);
      if (input.current) input.current.value = "";
      ref.current?.showModal();
      input.current?.focus();
    };
    window.addEventListener(RECONFIRM_EVENT, open);
    setReconfirmReady(true);
    return () => {
      window.removeEventListener(RECONFIRM_EVENT, open);
      setReconfirmReady(false);
    };
  }, []);

  const finish = (ok: boolean) => {
    const p = pending.current;
    pending.current = null;
    p?.resolve(ok);
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-t`}
      aria-describedby={`${id}-b`}
      data-sheet="bottom"
      onClose={() => finish(false)}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-md border border-line bg-surface p-0 text-ink shadow-e2 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none"
    >
      <form
        className="flex flex-col"
        onSubmit={async (e) => {
          e.preventDefault();
          const code = String(new FormData(e.currentTarget).get("code") ?? "").replace(/\s+/g, "");
          if (!/^\d{6}$/.test(code)) return setError(ta("admin.mfa.codeHint"));
          setBusy(true);
          setError(null);
          try {
            const res = await fetch(`${API_URL}/admin/auth/reconfirm`, {
              method: "POST",
              credentials: "include",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ code }),
            });
            const out = (await res.json().catch(() => null)) as { message?: string } | null;
            if (!res.ok) {
              setError(out?.message ?? ta("admin.errors.generic"));
              input.current?.select();
              return;
            }
            const p = pending.current;
            pending.current = null;
            ref.current?.close();
            p?.resolve(true);
          } catch {
            setError(ta("admin.errors.offline"));
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="px-5 pt-5">
          <div className="flex items-start gap-3">
            <span
              aria-hidden
              className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-sm bg-navy-subtle text-navy"
            >
              <ShieldCheck size={20} weight="fill" />
            </span>
            <div className="min-w-0">
              <h2 id={`${id}-t`} className="text-h3 font-semibold">
                {ta("admin.reconfirm.title")}
              </h2>
              <p id={`${id}-b`} className="mt-1.5 text-body-sm text-ink-2">
                {ta("admin.reconfirm.lead")}
              </p>
            </div>
          </div>
          <label htmlFor={`${id}-c`} className="mt-4 block text-body-sm font-medium">
            {ta("admin.mfa.codeLabel")}
          </label>
          <input
            ref={input}
            id={`${id}-c`}
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]*"
            maxLength={7}
            required
            aria-describedby={`${id}-h`}
            className="font-mono mt-1.5 h-11 w-full rounded-sm border border-control bg-surface px-3 text-body tracking-[0.3em] hover:border-ink"
          />
          <p id={`${id}-h`} className="mt-1 text-caption text-ink-3">
            {ta("admin.mfa.codeHint")}
          </p>
          {error ? (
            <p role="alert" className="mt-3 rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger">
              {error}
            </p>
          ) : null}
        </div>
        <div className="bg-head mt-5 flex flex-col-reverse gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={() => ref.current?.close()}>
            {ta("admin.common.goBack")}
          </Button>
          <Button type="submit" variant="primary" loading={busy}>
            {ta("admin.reconfirm.confirm")}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
