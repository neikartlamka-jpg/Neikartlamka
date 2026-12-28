"use client";

import { ta } from "@toumun/i18n/admin";
import type { AdminPasskey } from "@toumun/contracts";
import { useState, useSyncExternalStore, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Fingerprint, Plus, Trash } from "@phosphor-icons/react";
import { Button, Field, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { dateTime } from "@/lib/format";
import { createPasskey, passkeyAlreadyAdded, passkeyCancelled, passkeysSupported } from "@/lib/webauthn";
import { toast } from "./toast";

const noSubscribe = () => () => {};

/**
 * Passkeys on the Security page: the second step after the password, in place of the 6-digit code. Adding one needs
 * a name, the password and a current authenticator code, then the browser's fingerprint / face / screen-lock prompt.
 * Removing one needs the password. Forms are inline (like the backup codes), not dialogs.
 */
export function SecurityPasskeys({ passkeys, mfaEnabled }: { passkeys: AdminPasskey[]; mfaEnabled: boolean }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<AdminPasskey | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Known only in the browser; the server render assumes yes so the first client render matches.
  const supported = useSyncExternalStore(noSubscribe, passkeysSupported, () => true);

  function close() {
    setAdding(false);
    setRemoving(null);
    setError(null);
  }

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = String(f.get("name") ?? "").trim();
    const password = String(f.get("password") ?? "");
    const code = String(f.get("code") ?? "").replace(/\s+/g, "");
    if (!name || !password || !code) return setError(ta("admin.security.passkeyMissing"));
    if (!/^\d{6}$/.test(code)) return setError(ta("admin.security.badCode"));
    setBusy(true);
    setError(null);
    try {
      const { options } = await clientApi.admin.security.passkeyAddStart({ name, password, code });
      let response: Record<string, unknown>;
      try {
        response = await createPasskey(options);
      } catch (err) {
        setError(
          passkeyAlreadyAdded(err)
            ? ta("admin.security.passkeyExists")
            : passkeyCancelled(err)
              ? ta("admin.security.passkeyCancelled")
              : ta("admin.security.passkeyUnsupported"),
        );
        return;
      }
      await clientApi.admin.security.passkeyAddFinish({ response });
      close();
      toast(ta("admin.security.passkeyAdded"));
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!removing) return;
    const password = String(new FormData(e.currentTarget).get("password") ?? "");
    if (!password) return setError(ta("admin.security.passwordMissing"));
    setBusy(true);
    setError(null);
    try {
      await clientApi.admin.security.passkeyRemove({ id: removing.id, password });
      close();
      toast(ta("admin.security.passkeyRemoved"));
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const alert = error ? (
    <p role="alert" className="mt-4 rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger">
      {error}
    </p>
  ) : null;

  return (
    <div>
      <p className="max-w-2xl text-body-sm text-ink-2">{ta("admin.security.passkeysHelp")}</p>

      {passkeys.length ? (
        <ul aria-label={ta("admin.security.passkeysList")} className="mt-4 max-w-2xl divide-y divide-line rounded-md border border-line">
          {passkeys.map((p) => (
            <li key={p.id} className="px-4 py-3">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Fingerprint size={22} aria-hidden className="shrink-0 text-ink-3" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body font-medium text-ink">{p.name}</p>
                  <p className="text-caption text-ink-3">
                    {ta("admin.security.passkeyCreated", { when: dateTime(p.createdAt) })}
                    {" · "}
                    {p.lastUsedAt
                      ? ta("admin.security.passkeyLastUsed", { when: dateTime(p.lastUsedAt) })
                      : ta("admin.security.passkeyNeverUsed")}
                  </p>
                </div>
                {removing?.id !== p.id ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={ta("admin.security.passkeyRemoveLabel", { name: p.name })}
                    onClick={() => {
                      setAdding(false);
                      setError(null);
                      setRemoving(p);
                    }}
                  >
                    <Trash size={16} aria-hidden /> {ta("admin.security.passkeyRemove")}
                  </Button>
                ) : null}
              </div>
              {removing?.id === p.id ? (
                <form onSubmit={remove} noValidate aria-labelledby="pk-remove-title" className="mt-3 max-w-md rounded-md border border-line p-4">
                  <h3 id="pk-remove-title" className="text-body font-semibold text-ink">
                    {ta("admin.security.passkeyRemoveTitle", { name: p.name })}
                  </h3>
                  <p className="mt-1 text-body-sm text-ink-2">{ta("admin.security.passkeyRemoveLead")}</p>
                  <div className="mt-4">
                    <Field id="pk-remove-password" label={ta("admin.security.password")}>
                      <input
                        id="pk-remove-password"
                        name="password"
                        type="password"
                        autoComplete="current-password"
                        required
                        maxLength={200}
                        ref={(el) => el?.focus()}
                        className={inputClass}
                      />
                    </Field>
                  </div>
                  {alert}
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button type="submit" variant="danger" loading={busy}>
                      {ta("admin.security.passkeyRemoveConfirm")}
                    </Button>
                    <Button variant="secondary" onClick={close}>
                      {ta("admin.security.cancel")}
                    </Button>
                  </div>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-body font-semibold text-ink">{ta("admin.security.passkeysNone")}</p>
      )}

      {!supported ? (
        <p className="mt-4 max-w-2xl rounded-sm bg-sunken px-3 py-2.5 text-body-sm text-ink-2">
          {ta("admin.security.passkeyUnsupported")}
        </p>
      ) : !adding ? (
        <Button
          className="mt-4"
          variant="secondary"
          disabled={!mfaEnabled}
          onClick={() => {
            setRemoving(null);
            setError(null);
            setAdding(true);
          }}
        >
          <Plus size={16} aria-hidden /> {ta("admin.security.passkeyAdd")}
        </Button>
      ) : (
        <form onSubmit={add} noValidate aria-labelledby="pk-add-title" className="mt-5 max-w-md rounded-md border border-line p-4">
          <h3 id="pk-add-title" className="text-body font-semibold text-ink">
            {ta("admin.security.passkeyAddTitle")}
          </h3>
          <p className="mt-1 text-body-sm text-ink-2">{ta("admin.security.passkeyAddLead")}</p>
          <div className="mt-4 flex flex-col gap-4">
            <Field id="pk-name" label={ta("admin.security.passkeyName")} hint={ta("admin.security.passkeyNameHint")}>
              <input
                id="pk-name"
                name="name"
                type="text"
                autoComplete="off"
                required
                maxLength={60}
                ref={(el) => el?.focus()}
                className={inputClass}
              />
            </Field>
            <Field id="pk-password" label={ta("admin.security.password")}>
              <input
                id="pk-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                maxLength={200}
                className={inputClass}
              />
            </Field>
            <Field id="pk-code" label={ta("admin.security.code")} hint={ta("admin.security.codeHint")}>
              <input
                id="pk-code"
                name="code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={7}
                required
                spellCheck={false}
                aria-invalid={error ? true : undefined}
                className={`${inputClass} font-mono tracking-[0.2em] tabular-nums`}
              />
            </Field>
          </div>
          {alert}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button type="submit" loading={busy}>
              {busy ? ta("admin.security.passkeyWaiting") : ta("admin.security.passkeyContinue")}
            </Button>
            <Button variant="secondary" onClick={close}>
              {ta("admin.security.cancel")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
