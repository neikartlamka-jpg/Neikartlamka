"use client";

import { ta } from "@toumun/i18n/admin";
import { useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, DownloadSimple } from "@phosphor-icons/react";
import { Button, Field, inputClass } from "@toumun/ui-web";
import { toQR } from "toqr";
import { API_URL } from "@/lib/client-api";

interface Enrolment {
  totpURI: string;
  secret: string;
  backupCodes: string[];
}

async function post<T>(path: string, body: unknown): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  try {
    const res = await fetch(`${API_URL}${path}`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = (await res.json().catch(() => ({}))) as T & { message?: string };
    if (!res.ok) return { ok: false, message: j.message ?? ta("admin.errors.generic") };
    return { ok: true, data: j };
  } catch {
    return { ok: false, message: ta("admin.signin.offline") };
  }
}

/** The QR code as crisp SVG squares (toqr gives size × size modules), with the quiet zone scanners need. */
function QrCode({ value }: { value: string }) {
  const { size, path } = useMemo(() => {
    const bits = toQR(value);
    const n = Math.round(Math.sqrt(bits.length));
    let d = "";
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) if (bits[y * n + x]) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    return { size: n + 8, path: d };
  }, [value]);
  return (
    <svg
      role="img"
      aria-label={ta("admin.mfa.qrAlt")}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="aspect-square w-full max-w-[200px] rounded-sm border border-line bg-white"
    >
      <path d={path} fill="#0b1020" />
    </svg>
  );
}

function Steps({ step }: { step: 1 | 2 | 3 }) {
  const names = [ta("admin.mfa.step1"), ta("admin.mfa.step2"), ta("admin.mfa.step3")];
  return (
    <ol className="mb-6 grid grid-cols-3 gap-2" aria-label={ta("admin.mfa.stepOf", { step })}>
      {names.map((name, i) => {
        const n = i + 1;
        const state = n < step ? "done" : n === step ? "current" : "todo";
        return (
          <li key={name} aria-current={state === "current" ? "step" : undefined} className="min-w-0">
            <span
              aria-hidden="true"
              className={`block h-1 rounded-full ${state === "todo" ? "bg-line" : "bg-navy"}`}
            />
            <span
              className={`mt-2 block text-caption leading-snug ${state === "current" ? "font-semibold text-ink" : "text-ink-3"}`}
            >
              {name}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const groups = (s: string) => s.replace(/(.{4})/g, "$1 ").trim();

/** Three steps: confirm the password, add the key to the app and type its first code, save the backup codes. */
export function MfaSetup({ next, email }: { next: string; email: string }) {
  const router = useRouter();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [enrol, setEnrol] = useState<Enrolment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<"key" | "codes" | null>(null);
  const [saved, setSaved] = useState(false);

  async function start(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password") ?? "");
    if (!password) return setError(ta("admin.signin.missing"));
    setBusy(true);
    setError(null);
    const r = await post<Enrolment>("/admin/auth/mfa/setup", { password });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setEnrol(r.data);
    setStep(2);
  }

  async function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code") ?? "").trim();
    if (!code) return setError(ta("admin.mfa.missing"));
    setBusy(true);
    setError(null);
    const r = await post<{ ok: true }>("/admin/auth/mfa/confirm", { code });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setStep(3);
  }

  async function copy(what: "key" | "codes", text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      // Clipboard blocked: the text is on screen to copy by hand.
    }
  }

  function download(codes: string[]) {
    const text = `${ta("admin.mfa.codesFileTitle", { email })}\n\n${codes.join("\n")}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "neikart-admin-backup-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  const errorBox = error ? (
    <p role="alert" className="rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger">
      {error}
    </p>
  ) : null;

  return (
    <div>
      <Steps step={step} />
      <h1 className="text-h2 font-semibold text-ink">{ta("admin.mfa.setupTitle")}</h1>
      <p className="mt-2 text-body-sm text-ink-2">{ta("admin.mfa.setupLead")}</p>

      {step === 1 ? (
        <form className="mt-6 flex flex-col gap-5" onSubmit={start} noValidate>
          <Field id="password" label={ta("admin.mfa.passwordLabel")} hint={ta("admin.mfa.passwordHint")}>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              ref={(el) => el?.focus()}
              className={inputClass}
            />
          </Field>
          {errorBox}
          <Button type="submit" size="lg" full loading={busy}>
            {ta("admin.mfa.continue")}
          </Button>
        </form>
      ) : null}

      {step === 2 && enrol ? (
        <div className="mt-6">
          <p className="text-body-sm text-ink-2">{ta("admin.mfa.appsHint")}</p>
          <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-start">
            <div className="flex shrink-0 flex-col items-center gap-2 sm:w-[200px]">
              <QrCode value={enrol.totpURI} />
              <p className="text-caption text-ink-3">{ta("admin.mfa.scan")}</p>
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-body-sm text-ink-2">{ta("admin.mfa.cantScan")}</p>
              <p className="mt-2 break-all rounded-sm bg-sunken px-3 py-2 font-mono text-body-sm tracking-wide text-ink">
                {groups(enrol.secret)}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => copy("key", enrol.secret)}>
                  {copied === "key" ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
                  {copied === "key" ? ta("admin.mfa.copied") : ta("admin.mfa.copyKey")}
                </Button>
                <a
                  href={enrol.totpURI}
                  className="inline-flex min-h-11 items-center rounded-sm px-2 text-body-sm font-medium text-navy underline-offset-4 hover:underline sm:hidden"
                >
                  {ta("admin.mfa.openApp")}
                </a>
              </div>
            </div>
          </div>
          <form className="mt-6 flex flex-col gap-5" onSubmit={confirm} noValidate>
            <Field id="code" label={ta("admin.mfa.firstCode")} hint={ta("admin.mfa.codeHint")}>
              <input
                id="code"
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
            {errorBox}
            <Button type="submit" size="lg" full loading={busy}>
              {ta("admin.mfa.confirm")}
            </Button>
          </form>
        </div>
      ) : null}

      {step === 3 && enrol ? (
        <div className="mt-6">
          <h2 className="text-h3 font-semibold text-ink">{ta("admin.mfa.codesTitle")}</h2>
          <p className="mt-1 text-body-sm text-ink-2">{ta("admin.mfa.codesLead")}</p>
          <ul
            aria-label={ta("admin.mfa.codesTitle")}
            className="mt-4 grid grid-cols-2 gap-2 rounded-sm bg-sunken p-3 font-mono text-body-sm tabular-nums text-ink"
          >
            {enrol.backupCodes.map((c) => (
              <li key={c} className="text-center">
                {c}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => copy("codes", enrol.backupCodes.join("\n"))}>
              {copied === "codes" ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
              {copied === "codes" ? ta("admin.mfa.copied") : ta("admin.mfa.copyCodes")}
            </Button>
            <Button variant="secondary" onClick={() => download(enrol.backupCodes)}>
              <DownloadSimple size={16} aria-hidden /> {ta("admin.mfa.downloadCodes")}
            </Button>
          </div>
          <label className="mt-5 flex min-h-11 cursor-pointer items-start gap-3 text-body-sm text-ink">
            <input
              type="checkbox"
              checked={saved}
              onChange={(e) => setSaved(e.target.checked)}
              className="mt-0.5 size-5 shrink-0 accent-[var(--color-navy)]"
            />
            {ta("admin.mfa.savedCheck")}
          </label>
          <Button
            className="mt-4"
            size="lg"
            full
            disabled={!saved}
            onClick={() => {
              router.replace(next);
              router.refresh();
            }}
          >
            {ta("admin.mfa.done")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
