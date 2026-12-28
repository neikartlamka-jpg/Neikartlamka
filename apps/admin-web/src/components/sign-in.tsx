"use client";

import { ta } from "@toumun/i18n/admin";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeSlash, Fingerprint } from "@phosphor-icons/react";
import { Button, Field, inputClass } from "@toumun/ui-web";
import { API_URL } from "@/lib/client-api";
import { getPasskey, passkeyCancelled, passkeysSupported } from "@/lib/webauthn";

/**
 * Staff sign-in: email and password, then the second step: a passkey (when the person added one on the Security
 * page; offered first), a code from the authenticator app, or a backup code.
 * A first sign-in goes to the authenticator set-up instead. There is no sign-up; the owner's account comes from
 * the server's settings and other staff are invited by the owner.
 */
export function SignIn({ next }: { next: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const [step, setStep] = useState<"password" | "code">("password");
  const [hasPasskey, setHasPasskey] = useState(false);

  if (step === "code")
    return (
      <SecondStep
        next={next}
        hasPasskey={hasPasskey}
        onRestart={() => {
          setStep("password");
          setError(null);
        }}
      />
    );

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get("email") ?? "").trim();
    const password = String(f.get("password") ?? "");
    if (!email || !password) {
      setError(ta("admin.signin.missing"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/admin/auth/sign-in`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const j = (await res.json().catch(() => ({}))) as { message?: string; next?: string; passkey?: boolean };
      if (!res.ok) {
        setError(j.message ?? ta("admin.signin.wrong"));
        return;
      }
      if (j.next === "code") {
        setHasPasskey(j.passkey === true);
        setStep("code");
        return;
      }
      if (j.next === "setup") {
        router.replace(`/mfa/setup${next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`);
        return;
      }
      router.replace(next);
      router.refresh();
    } catch {
      setError(ta("admin.signin.offline"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <h1 className="text-h1 font-semibold text-ink">{ta("admin.signin.title")}</h1>
      <p className="mt-2 text-body-sm text-ink-2">{ta("admin.signin.lead")}</p>
      <form className="mt-8 flex flex-col gap-5" onSubmit={onSubmit} noValidate>
        <Field id="email" label={ta("admin.signin.email")}>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            required
            ref={(el) => el?.focus()}
            spellCheck={false}
            className={inputClass}
          />
        </Field>
        <Field id="password" label={ta("admin.signin.password")}>
          <div className="relative">
            <input
              id="password"
              name="password"
              type={show ? "text" : "password"}
              autoComplete="current-password"
              required
              className={`${inputClass} pr-12`}
            />
            <button
              type="button"
              onClick={() => setShow((s) => !s)}
              aria-label={show ? ta("admin.signin.hidePassword") : ta("admin.signin.showPassword")}
              aria-pressed={show}
              aria-controls="password"
              className="absolute inset-y-0 right-0 inline-flex w-11 items-center justify-center rounded-r-sm text-ink-3 hover:text-ink"
            >
              {show ? <EyeSlash size={20} aria-hidden /> : <Eye size={20} aria-hidden />}
            </button>
          </div>
        </Field>
        {error ? (
          <p
            role="alert"
            className="rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
          >
            {error}
          </p>
        ) : null}
        <Button type="submit" size="lg" full loading={busy}>
          {ta("admin.signin.submit")}
        </Button>
      </form>
      <p className="mt-6 text-caption text-ink-3">{ta("admin.signin.forgot")}</p>
    </div>
  );
}

type Method = "passkey" | "totp" | "backup";

/** Step 2: a passkey, the authenticator code, or a one-time backup code. */
function SecondStep({
  next,
  hasPasskey,
  onRestart,
}: {
  next: string;
  hasPasskey: boolean;
  onRestart: () => void;
}) {
  const router = useRouter();
  const canPasskey = hasPasskey && passkeysSupported();
  const [method, setMethod] = useState<Method>(canPasskey ? "passkey" : "totp");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function post(path: string, body?: unknown) {
    const res = await fetch(`${API_URL}${path}`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    const j = (await res.json().catch(() => ({}))) as Record<string, unknown> & {
      message?: string;
      restart?: boolean;
    };
    return { ok: res.ok, j };
  }

  /** Options from the API, the browser's passkey prompt, then the answer back to the API. */
  async function signInWithPasskey() {
    setBusy(true);
    setError(null);
    try {
      const start = await post("/admin/auth/mfa/passkey/options");
      if (!start.ok) {
        if (start.j.restart) onRestart();
        setError(start.j.message ?? ta("admin.errors.generic"));
        return;
      }
      let response: Record<string, unknown>;
      try {
        response = await getPasskey(start.j);
      } catch (err) {
        setError(passkeyCancelled(err) ? ta("admin.mfa.passkeyCancelled") : ta("admin.mfa.passkeyUnsupported"));
        return;
      }
      const done = await post("/admin/auth/mfa/passkey/verify", { response });
      if (!done.ok) {
        if (done.j.restart) onRestart();
        setError(done.j.message ?? ta("admin.errors.generic"));
        return;
      }
      router.replace(next);
      router.refresh();
    } catch {
      setError(ta("admin.signin.offline"));
    } finally {
      setBusy(false);
    }
  }

  function switchTo(m: Method) {
    setMethod(m);
    setError(null);
  }

  const others: { m: Method; label: string }[] = (
    [
      { m: "passkey", label: ta("admin.mfa.usePasskey") },
      { m: "totp", label: ta("admin.mfa.useApp") },
      { m: "backup", label: ta("admin.mfa.useBackup") },
    ] as const
  ).filter((o) => o.m !== method && (o.m !== "passkey" || canPasskey));

  const switches = (
    <div className="mt-6 flex flex-col items-start gap-1">
      {others.map((o) => (
        <button
          key={o.m}
          type="button"
          onClick={() => switchTo(o.m)}
          className="min-h-11 rounded-sm text-body-sm font-medium text-navy underline-offset-4 hover:underline"
        >
          {o.label}
        </button>
      ))}
      <button
        type="button"
        onClick={onRestart}
        className="min-h-11 rounded-sm text-body-sm text-ink-2 underline-offset-4 hover:underline"
      >
        {ta("admin.mfa.startOver")}
      </button>
    </div>
  );

  if (method === "passkey")
    return (
      <div>
        <h1 className="text-h1 font-semibold text-ink">{ta("admin.mfa.passkeyTitle")}</h1>
        <p className="mt-2 text-body-sm text-ink-2">{ta("admin.mfa.passkeyLead")}</p>
        <div className="mt-8 flex flex-col gap-5">
          {error ? (
            <p role="alert" className="rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger">
              {error}
            </p>
          ) : null}
          <Button size="lg" full loading={busy} onClick={signInWithPasskey}>
            <Fingerprint size={20} aria-hidden />
            {busy ? ta("admin.mfa.passkeyWaiting") : ta("admin.mfa.passkeyButton")}
          </Button>
        </div>
        {switches}
        <p className="mt-4 text-caption text-ink-3">{ta("admin.mfa.lostPhone")}</p>
      </div>
    );

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code") ?? "").trim();
    if (!code) {
      setError(ta("admin.mfa.missing"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/admin/auth/mfa/verify`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, method: method === "backup" ? "backup" : "totp" }),
      });
      const j = (await res.json().catch(() => ({}))) as { message?: string; restart?: boolean };
      if (!res.ok) {
        if (j.restart) onRestart();
        setError(j.message ?? ta("admin.errors.generic"));
        return;
      }
      router.replace(next);
      router.refresh();
    } catch {
      setError(ta("admin.signin.offline"));
    } finally {
      setBusy(false);
    }
  }

  const totp = method === "totp";
  return (
    <div>
      <h1 className="text-h1 font-semibold text-ink">
        {totp ? ta("admin.mfa.codeTitle") : ta("admin.mfa.backupTitle")}
      </h1>
      <p className="mt-2 text-body-sm text-ink-2">
        {totp ? ta("admin.mfa.codeLead") : ta("admin.mfa.backupLead")}
      </p>
      <form key={method} className="mt-8 flex flex-col gap-5" onSubmit={onSubmit} noValidate>
        <Field
          id="code"
          label={totp ? ta("admin.mfa.codeLabel") : ta("admin.mfa.backupLabel")}
          hint={totp ? ta("admin.mfa.codeHint") : ta("admin.mfa.backupHint")}
        >
          <input
            id="code"
            name="code"
            type="text"
            inputMode={totp ? "numeric" : "text"}
            autoComplete="one-time-code"
            pattern={totp ? "[0-9 ]*" : undefined}
            maxLength={totp ? 7 : 11}
            required
            ref={(el) => el?.focus()}
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            className={`${inputClass} font-mono tracking-[0.2em] tabular-nums`}
          />
        </Field>
        {error ? (
          <p role="alert" className="rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger">
            {error}
          </p>
        ) : null}
        <Button type="submit" size="lg" full loading={busy}>
          {ta("admin.mfa.verify")}
        </Button>
      </form>
      {switches}
      <p className="mt-4 text-caption text-ink-3">{ta("admin.mfa.lostPhone")}</p>
    </div>
  );
}
