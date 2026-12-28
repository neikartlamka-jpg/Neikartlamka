"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { CheckCircle, EnvelopeSimple, Eye, EyeSlash } from "@phosphor-icons/react";
import type { Translate } from "@toumun/i18n";
import { useT } from "@toumun/i18n/react";
import { Button, Field, buttonClass, cn, inputClass } from "@toumun/ui-web";
import { useTurnstile } from "@toumun/ui-web/auth-guard";
import { markJustSignedIn } from "@toumun/ui-web/passkey";
import {
  authErrorText,
  requestPasswordReset,
  resendVerification,
  resetPassword,
  signInEmail,
  signUpEmail,
} from "@/lib/auth-client";
import { useAuthOptions } from "@/lib/auth-options";
import { errorMessage } from "@/lib/client-api";
import { richText } from "@/lib/rich-text";
import { AgreeTerms, AuthHeading, FormError, authLink, focusFirstInvalid } from "./auth-ui";
import { MIN_PASSWORD_LENGTH } from "@toumun/domain";

/** Where each email step lives on this site. Sign-in and sign-up are tabs of /account. */
export interface EmailAuthPaths {
  phone: string;
  signIn: string;
  signUp: string;
  forgot: string;
  reset: string;
  terms: string;
  privacy: string;
}

export const EMAIL_PATHS: EmailAuthPaths = {
  phone: "/account",
  signIn: "/account?tab=email",
  signUp: "/account?tab=email&mode=signup",
  forgot: "/account/forgot-password",
  reset: "/account/reset-password",
  terms: "/legal/terms",
  privacy: "/legal/privacy",
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Adds ?next= (or &next=) unless the destination is the account page itself. */
export const withNext = (path: string, next: string) =>
  next && next !== "/account" && next !== "/"
    ? `${path}${path.includes("?") ? "&" : "?"}next=${encodeURIComponent(next)}`
    : path;

type Errors = Partial<Record<"name" | "email" | "password" | "confirm" | "agree", string>>;

function PasswordInput({
  id,
  autoComplete,
  describedBy,
  invalid,
  onInput,
}: {
  id: string;
  autoComplete: string;
  describedBy?: string;
  invalid?: boolean;
  onInput?: (v: string) => void;
}) {
  const t = useT();
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        name={id}
        type={shown ? "text" : "password"}
        autoComplete={autoComplete}
        required
        minLength={MIN_PASSWORD_LENGTH}
        maxLength={128}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        onInput={(e) => onInput?.(e.currentTarget.value)}
        className={`${inputClass} pr-12`}
      />
      <button
        type="button"
        onClick={() => setShown((s) => !s)}
        aria-label={shown ? t("web.auth.hidePassword") : t("web.auth.showPassword")}
        aria-pressed={shown}
        className="absolute inset-y-0 right-0 inline-flex w-11 items-center justify-center rounded-r-sm text-ink-3 hover:text-ink"
      >
        {shown ? <EyeSlash size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
      </button>
    </div>
  );
}

/** "Check your inbox"-style confirmation, same layout as every other step. */
function Sent({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="step-in" role="status">
      <span className="inline-flex size-12 items-center justify-center rounded-full bg-navy-subtle text-navy">
        <EnvelopeSimple size={24} aria-hidden />
      </span>
      <div className="mt-4">
        <AuthHeading title={title} />
      </div>
      <div className="mt-2 text-body-sm text-ink-2">{children}</div>
      {action ? <div className="mt-6 flex flex-col gap-1">{action}</div> : null}
    </div>
  );
}

/** Email + password sign-in. Inside the /account card it has no heading of its own (`embedded`). */
export function EmailSignIn({
  next,
  paths = EMAIL_PATHS,
  verified,
  embedded = false,
}: {
  next: string;
  paths?: EmailAuthPaths;
  verified?: boolean;
  embedded?: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [unverified, setUnverified] = useState<string | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const email = String(data.get("email") ?? "").trim();
    const password = String(data.get("password") ?? "");
    const errs: Errors = {};
    if (!EMAIL_RE.test(email)) errs.email = t("web.auth.error.emailInvalid");
    if (!password) errs.password = t("web.auth.error.passwordRequired");
    setFields(errs);
    setError(null);
    if (Object.keys(errs).length) return focusFirstInvalid(e.currentTarget);
    setBusy(true);
    try {
      await signInEmail(email, password);
      markJustSignedIn();
      router.replace(next);
      router.refresh();
    } catch (err) {
      const english = errorMessage(err);
      const msg = authErrorText(err, t);
      if (/confirm your email/i.test(english)) setUnverified(email);
      else if (/incorrect/i.test(english)) setFields({ password: msg });
      else setError(msg);
      setBusy(false);
    }
  }

  if (unverified) {
    return (
      <Sent
        title={t("web.auth.confirmFirst.title")}
        action={
          <Button variant="secondary" size="lg" full onClick={() => setUnverified(null)}>
            {t("web.auth.backToSignIn")}
          </Button>
        }
      >
        {richText(t("web.auth.confirmFirst.body"), {
          email: <span className="font-medium text-ink">{unverified}</span>,
        })}
      </Sent>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {embedded ? null : (
        <AuthHeading
          title={t("web.auth.emailSignIn.title")}
          subtitle={t("web.auth.emailSignIn.sub")}
        />
      )}
      {verified ? (
        <p
          role="status"
          className="flex items-center gap-2 rounded-sm bg-success-subtle px-3 py-2.5 text-body-sm text-success"
        >
          <CheckCircle size={18} aria-hidden /> {t("web.auth.emailConfirmed")}
        </p>
      ) : null}
      <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <Field id="email" label={t("web.auth.email")} error={fields.email}>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            required
            aria-invalid={!!fields.email || undefined}
            aria-describedby={fields.email ? "email-error" : undefined}
            className={inputClass}
          />
        </Field>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <label htmlFor="password" className="text-body-sm font-medium text-ink">
              {t("web.auth.password")}
            </label>
            <Link
              href={withNext(paths.forgot, next)}
              className="text-body-sm font-medium text-navy underline-offset-2 hover:underline"
            >
              {t("web.auth.forgotLink")}
            </Link>
          </div>
          <PasswordInput
            id="password"
            autoComplete="current-password"
            invalid={!!fields.password}
            describedBy={fields.password ? "password-error" : undefined}
          />
          {fields.password ? (
            <p id="password-error" className="text-body-sm text-danger">
              {fields.password}
            </p>
          ) : null}
        </div>
        <FormError error={error} />
        <Button type="submit" size="lg" full loading={busy} className="mt-2">
          {t("account.signIn")}
        </Button>
      </form>
    </div>
  );
}

/** "8+ characters" meter: length is the rule; the hint just says how close you are. */
function strength(pw: string, t: Translate): { label: string; level: 0 | 1 | 2 | 3 } {
  if (!pw) return { label: t("web.auth.pw.min"), level: 0 };
  if (pw.length < MIN_PASSWORD_LENGTH) return { label: t("web.auth.pw.more", { count: MIN_PASSWORD_LENGTH - pw.length }), level: 1 };
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (pw.length >= 12 && kinds >= 3) return { label: t("web.auth.pw.strong"), level: 3 };
  return { label: t("web.auth.pw.good"), level: 2 };
}

/** Registration with email + password. Consent is required and recorded by the API with the terms version. */
export function EmailSignUp({
  next,
  paths = EMAIL_PATHS,
  intro,
  embedded = false,
  onChangeEmail,
}: {
  next: string;
  paths?: EmailAuthPaths;
  intro?: string;
  embedded?: boolean;
  onChangeEmail?: () => void;
}) {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const [pw, setPw] = useState("");
  const meter = strength(pw, t);
  const { getToken: turnstileToken, mount: turnstileMount } = useTurnstile(
    useAuthOptions().turnstileSiteKey,
  );

  const callbackURL = () =>
    `${window.location.origin}${withNext(`${paths.signIn}${paths.signIn.includes("?") ? "&" : "?"}verified=1`, next)}`;

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    const email = String(data.get("email") ?? "")
      .trim()
      .toLowerCase();
    const password = String(data.get("password") ?? "");
    const errs: Errors = {};
    if (name.length < 2) errs.name = t("web.auth.error.nameRequired");
    if (!EMAIL_RE.test(email)) errs.email = t("web.auth.error.emailInvalid");
    if (password.length < MIN_PASSWORD_LENGTH) errs.password = t("web.auth.error.passwordShort");
    if (!data.get("agree")) errs.agree = t("web.auth.error.agreeRequired");
    setFields(errs);
    setError(null);
    if (Object.keys(errs).length) return focusFirstInvalid(e.currentTarget);
    setBusy(true);
    try {
      await signUpEmail({
        name,
        email,
        password,
        callbackURL: callbackURL(),
        turnstileToken: await turnstileToken(),
      });
      setSentTo(email);
    } catch (err) {
      setError(authErrorText(err, t));
    } finally {
      setBusy(false);
    }
  }

  if (sentTo) {
    return (
      <Sent
        title={t("web.auth.inbox.title")}
        action={
          <>
            <Button
              variant="secondary"
              size="lg"
              full
              disabled={resent}
              onClick={async () => {
                try {
                  await resendVerification(sentTo, callbackURL());
                  setResent(true);
                } catch (err) {
                  setError(authErrorText(err, t));
                }
              }}
            >
              {resent ? t("web.auth.signUp.linkSentAgain") : t("web.auth.signUp.sendLinkAgain")}
            </Button>
            <button
              type="button"
              className={cn(authLink, "self-start")}
              onClick={() => {
                setSentTo(null);
                setResent(false);
                onChangeEmail?.();
              }}
            >
              {t("web.auth.signUp.differentEmail")}
            </button>
            <FormError error={error} />
          </>
        }
      >
        {richText(t("web.auth.signUp.sent"), {
          email: <span className="font-medium break-all text-ink">{sentTo}</span>,
        })}
      </Sent>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {embedded ? null : (
        <AuthHeading
          title={t("web.auth.signUp.title")}
          subtitle={intro ?? t("web.auth.signUp.sub")}
        />
      )}
      <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <Field id="name" label={t("web.auth.yourName")} error={fields.name}>
          <input
            id="name"
            name="name"
            autoComplete="name"
            required
            minLength={2}
            maxLength={60}
            aria-invalid={!!fields.name || undefined}
            aria-describedby={fields.name ? "name-error" : undefined}
            className={inputClass}
          />
        </Field>
        <Field id="email" label={t("web.auth.email")} error={fields.email}>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            required
            aria-invalid={!!fields.email || undefined}
            aria-describedby={fields.email ? "email-error" : undefined}
            className={inputClass}
          />
        </Field>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="password" className="text-body-sm font-medium text-ink">
            {t("web.auth.password")}
          </label>
          <PasswordInput
            id="password"
            autoComplete="new-password"
            describedBy="password-hint"
            invalid={!!fields.password}
            onInput={setPw}
          />
          <div className="flex gap-1" aria-hidden="true">
            {[1, 2, 3].map((n) => (
              <span
                key={n}
                className={cn(
                  "h-1 flex-1 rounded-full transition-colors duration-200",
                  meter.level >= n ? (meter.level === 1 ? "bg-warning" : "bg-success") : "bg-line",
                )}
              />
            ))}
          </div>
          <p
            id="password-hint"
            aria-live="polite"
            className={cn("text-body-sm", fields.password ? "text-danger" : "text-ink-3")}
          >
            {fields.password ?? meter.label}
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="flex min-h-11 items-start gap-3 py-1 text-body-sm text-ink">
            <input
              type="checkbox"
              name="agree"
              required
              aria-invalid={!!fields.agree || undefined}
              aria-describedby={fields.agree ? "agree-error" : undefined}
              className="mt-0.5 size-5 shrink-0 accent-navy"
            />
            <span>
              <AgreeTerms terms={paths.terms} privacy={paths.privacy} />
            </span>
          </label>
          {fields.agree ? (
            <p id="agree-error" className="text-body-sm text-danger">
              {fields.agree}
            </p>
          ) : null}
        </div>
        <FormError error={error} />
        <Button type="submit" size="lg" full loading={busy} className="mt-2">
          {t("web.auth.createAccount")}
        </Button>
        <div ref={turnstileMount} />
      </form>
    </div>
  );
}

/** Step one of a reset: ask for the email, always answer the same way (no hint whether it is registered). */
export function ForgotPassword({ paths = EMAIL_PATHS }: { paths?: EmailAuthPaths }) {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "")
      .trim()
      .toLowerCase();
    setError(null);
    if (!EMAIL_RE.test(email)) return setFieldError(t("web.auth.error.emailInvalid"));
    setFieldError(null);
    setBusy(true);
    try {
      await requestPasswordReset(email, `${window.location.origin}${paths.reset}`);
      setSentTo(email);
    } catch (err) {
      setError(authErrorText(err, t));
    } finally {
      setBusy(false);
    }
  }

  if (sentTo) {
    return (
      <Sent
        title={t("web.auth.inbox.title")}
        action={
          <Link href={paths.signIn} className={cn(authLink, "self-start")}>
            {t("web.auth.backToSignIn")}
          </Link>
        }
      >
        {richText(t("web.auth.forgot.sent"), {
          email: <span className="font-medium break-all text-ink">{sentTo}</span>,
        })}
      </Sent>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <AuthHeading title={t("web.auth.forgot.title")} subtitle={t("web.auth.forgot.sub")} />
      <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <Field id="email" label={t("web.auth.email")} error={fieldError}>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            required
            aria-invalid={!!fieldError || undefined}
            aria-describedby={fieldError ? "email-error" : undefined}
            className={inputClass}
          />
        </Field>
        <FormError error={error} />
        <Button type="submit" size="lg" full loading={busy} className="mt-2">
          {t("web.auth.forgot.send")}
        </Button>
      </form>
      <Link href={paths.signIn} className={cn(authLink, "-mt-2 self-start text-body-sm")}>
        {t("web.auth.backToSignIn")}
      </Link>
    </div>
  );
}

/** Step two: the emailed link lands here with ?token=… (or ?error=INVALID_TOKEN). */
export function ResetPassword({
  token,
  linkError,
  paths = EMAIL_PATHS,
}: {
  token: string | null;
  linkError: boolean;
  paths?: EmailAuthPaths;
}) {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  if (!token || linkError) {
    return (
      <Sent
        title={t("web.auth.reset.badTitle")}
        action={
          <Link href={paths.forgot} className={buttonClass({ size: "lg", full: true })}>
            {t("web.auth.reset.askNew")}
          </Link>
        }
      >
        {t("web.auth.reset.badBody")}
      </Sent>
    );
  }

  if (done) {
    return (
      <Sent
        title={t("web.auth.reset.doneTitle")}
        action={
          <Link href={paths.signIn} className={buttonClass({ size: "lg", full: true })}>
            {t("account.signIn")}
          </Link>
        }
      >
        {t("web.auth.reset.doneBody")}
      </Sent>
    );
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const password = String(data.get("password") ?? "");
    const errs: Errors = {};
    if (password.length < MIN_PASSWORD_LENGTH) errs.password = t("web.auth.error.passwordShort");
    else if (password !== String(data.get("confirm") ?? ""))
      errs.confirm = t("web.auth.error.mismatch");
    setFields(errs);
    setError(null);
    if (Object.keys(errs).length) return focusFirstInvalid(e.currentTarget);
    setBusy(true);
    try {
      await resetPassword(token!, password);
      setDone(true);
    } catch (err) {
      setError(authErrorText(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <AuthHeading title={t("web.auth.reset.title")} subtitle={t("web.auth.reset.sub")} />
      <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <Field id="password" label={t("web.auth.reset.newPassword")} error={fields.password}>
          <PasswordInput
            id="password"
            autoComplete="new-password"
            invalid={!!fields.password}
            describedBy={fields.password ? "password-error" : undefined}
          />
        </Field>
        <Field id="confirm" label={t("web.auth.reset.typeAgain")} error={fields.confirm}>
          <PasswordInput
            id="confirm"
            autoComplete="new-password"
            invalid={!!fields.confirm}
            describedBy={fields.confirm ? "confirm-error" : undefined}
          />
        </Field>
        <FormError error={error} />
        <Button type="submit" size="lg" full loading={busy} className="mt-2">
          {t("web.auth.reset.save")}
        </Button>
      </form>
    </div>
  );
}
