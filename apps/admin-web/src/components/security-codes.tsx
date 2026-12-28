"use client";

import { ta } from "@toumun/i18n/admin";
import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowsClockwise, Check, Copy, DownloadSimple, WarningCircle } from "@phosphor-icons/react";
import { Button, Field, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { dateTime } from "@/lib/format";

type Step = "idle" | "confirm" | "codes";

/**
 * Backup codes on the Security page: how many are left, and a fresh set of 10 after the password and a current
 * authenticator code. The new codes are shown once, inline (not in a dialog, so Esc can't lose them), with copy
 * and download; "Done" only after ticking that they're saved.
 */
export function SecurityCodes({
  email,
  left,
  issuedAt,
}: {
  email: string;
  left: number | null;
  issuedAt: string | null;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("idle");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codes, setCodes] = useState<{ list: string[]; at: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const password = String(data.get("password") ?? "");
    const code = String(data.get("code") ?? "").replace(/\s+/g, "");
    if (!password || !code) return setError(ta("admin.security.missing"));
    if (!/^\d{6}$/.test(code)) return setError(ta("admin.security.badCode"));
    setBusy(true);
    setError(null);
    try {
      const r = await clientApi.admin.security.regenerateBackupCodes({ password, code });
      setCodes({ list: r.backupCodes, at: r.issuedAt });
      setSaved(false);
      setStep("codes");
      // Move focus to the new codes' heading so screen readers announce them.
      requestAnimationFrame(() => heading.current?.focus());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function copy(list: string[]) {
    try {
      await navigator.clipboard.writeText(list.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: the codes are on screen to copy by hand.
    }
  }

  function download(list: string[], at: string) {
    const text = `${ta("admin.security.fileTitle", { email, when: dateTime(at) })}\n\n${list.join("\n")}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "neikart-admin-backup-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  if (step === "codes" && codes)
    return (
      <div>
        <h3 ref={heading} tabIndex={-1} className="text-body font-semibold text-ink outline-none">
          {ta("admin.security.newTitle")}
        </h3>
        <p className="mt-1 text-body-sm text-ink-2">{ta("admin.security.newLead")}</p>
        <ul
          aria-label={ta("admin.security.newTitle")}
          className="max-w-md font-mono mt-4 grid grid-cols-1 gap-2 rounded-sm bg-sunken p-3 text-body-sm text-ink tabular-nums min-[400px]:grid-cols-2"
        >
          {codes.list.map((c) => (
            <li key={c} className="tracking-wide text-center select-all">
              {c}
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => copy(codes.list)}>
            {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
            {copied ? ta("admin.security.copied") : ta("admin.security.copy")}
          </Button>
          <Button variant="secondary" onClick={() => download(codes.list, codes.at)}>
            <DownloadSimple size={16} aria-hidden /> {ta("admin.security.download")}
          </Button>
        </div>
        <label className="mt-5 flex min-h-11 cursor-pointer items-start gap-3 text-body-sm text-ink">
          <input
            type="checkbox"
            checked={saved}
            onChange={(e) => setSaved(e.target.checked)}
            className="mt-0.5 size-5 shrink-0 accent-[var(--color-navy)]"
          />
          {ta("admin.security.savedCheck")}
        </label>
        <Button
          className="mt-3"
          disabled={!saved}
          onClick={() => {
            setCodes(null);
            setStep("idle");
            router.refresh();
          }}
        >
          {ta("admin.security.done")}
        </Button>
      </div>
    );

  return (
    <div>
      <p className="text-body font-semibold text-ink">
        {left === null
          ? ta("admin.security.codesUnknown")
          : ta("admin.security.codesLeft", { count: left })}
      </p>
      {issuedAt ? (
        <p className="mt-0.5 text-caption text-ink-3">
          {ta("admin.security.codesIssued", { when: dateTime(issuedAt) })}
        </p>
      ) : null}
      {left !== null && left <= 3 ? (
        <p className="mt-3 flex items-start gap-2 rounded-sm bg-warning-subtle px-3 py-2.5 text-body-sm text-ink">
          <WarningCircle size={18} aria-hidden className="mt-px shrink-0 text-warning" />
          {left === 0 ? ta("admin.security.codesNone") : ta("admin.security.codesLow")}
        </p>
      ) : null}
      <p className="max-w-2xl mt-3 text-body-sm text-ink-2">{ta("admin.security.codesHelp")}</p>

      {step === "idle" ? (
        <Button className="mt-4" variant="secondary" onClick={() => setStep("confirm")}>
          <ArrowsClockwise size={16} aria-hidden /> {ta("admin.security.regenerate")}
        </Button>
      ) : (
        <form
          onSubmit={submit}
          noValidate
          aria-labelledby="sec-confirm-title"
          className="max-w-md mt-5 rounded-md border border-line p-4"
        >
          <h3 id="sec-confirm-title" className="text-body font-semibold text-ink">
            {ta("admin.security.confirmTitle")}
          </h3>
          <p className="mt-1 text-body-sm text-ink-2">{ta("admin.security.confirmLead")}</p>
          <div className="mt-4 flex flex-col gap-4">
            <Field id="sec-password" label={ta("admin.security.password")}>
              <input
                id="sec-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                maxLength={200}
                ref={(el) => el?.focus()}
                className={inputClass}
              />
            </Field>
            <Field
              id="sec-code"
              label={ta("admin.security.code")}
              hint={ta("admin.security.codeHint")}
            >
              <input
                id="sec-code"
                name="code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={7}
                required
                spellCheck={false}
                aria-describedby="sec-code-hint"
                aria-invalid={error ? true : undefined}
                className={`${inputClass} font-mono tracking-[0.2em] tabular-nums`}
              />
            </Field>
          </div>
          {error ? (
            <p
              role="alert"
              className="mt-4 rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
            >
              {error}
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button type="submit" loading={busy}>
              {ta("admin.security.submit")}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setStep("idle");
                setError(null);
              }}
            >
              {ta("admin.security.cancel")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
