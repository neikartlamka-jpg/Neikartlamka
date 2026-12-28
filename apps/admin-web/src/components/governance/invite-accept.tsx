"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useState, type FormEvent } from "react";
import Link from "next/link";
import { CheckCircle } from "@phosphor-icons/react";
import { Button, inputClass } from "@toumun/ui-web";
import { API_URL } from "@/lib/client-api";

export function InviteAccept({ token, email }: { token: string; email: string }) {
  const id = useId();
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const password = String(f.get("password") ?? "");
    const again = String(f.get("again") ?? "");
    if (password.length < 12) return setError(ta("admin.invite.tooShort"));
    if (password !== again) return setError(ta("admin.invite.mismatch"));
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/admin/auth/invite/accept`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const j = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) return setError(j.message ?? ta("admin.errors.generic"));
      setDone(true);
    } catch {
      setError(ta("admin.errors.generic"));
    } finally {
      setBusy(false);
    }
  }

  if (done)
    return (
      <div className="mt-6 flex flex-col gap-3" role="status">
        <p className="flex items-center gap-2 text-body font-semibold text-success">
          <CheckCircle size={22} weight="fill" aria-hidden />
          {ta("admin.invite.doneTitle")}
        </p>
        <p className="text-body-sm text-ink-2">{ta("admin.invite.doneBody")}</p>
        <Link
          href="/signin"
          className="inline-flex h-11 items-center justify-center rounded-sm bg-navy px-4 text-body-sm font-medium text-white hover:bg-navy-pressed"
        >
          {ta("admin.invite.signIn")}
        </Link>
      </div>
    );

  return (
    <form onSubmit={submit} noValidate className="mt-6 flex flex-col gap-4">
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-p`} className="text-body-sm font-medium">
          {ta("admin.invite.password")}
        </label>
        <input
          id={`${id}-p`}
          name="password"
          type={show ? "text" : "password"}
          autoComplete="new-password"
          minLength={12}
          maxLength={128}
          required
          aria-describedby={`${id}-ph`}
          className={inputClass}
        />
        <p id={`${id}-ph`} className="text-caption text-ink-3">
          {ta("admin.invite.passwordHint")}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-a`} className="text-body-sm font-medium">
          {ta("admin.invite.confirm")}
        </label>
        <input
          id={`${id}-a`}
          name="again"
          type={show ? "text" : "password"}
          autoComplete="new-password"
          maxLength={128}
          required
          className={inputClass}
        />
      </div>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-body-sm">
        <input
          type="checkbox"
          checked={show}
          onChange={(e) => setShow(e.target.checked)}
          className="size-4 accent-[var(--color-navy)]"
        />
        {ta("admin.invite.show")}
      </label>
      {error ? (
        <p
          role="alert"
          className="rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
        >
          {error}
        </p>
      ) : null}
      <Button type="submit" loading={busy} full>
        {ta("admin.invite.submit")}
      </Button>
      <p className="text-caption text-ink-3">{ta("admin.invite.next")}</p>
    </form>
  );
}
