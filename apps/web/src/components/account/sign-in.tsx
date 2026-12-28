"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { Fingerprint, Info } from "@phosphor-icons/react";
import { Button, Field, inputClass } from "@toumun/ui-web";
import { useTurnstile, useWebOtp } from "@toumun/ui-web/auth-guard";
import { markJustSignedIn, PasskeySignInButton } from "@toumun/ui-web/passkey";
import { useT } from "@toumun/i18n/react";
import { normalizeIndianMobile } from "@toumun/utils/phone";
import { authErrorText, devOtp, googleSignIn, sendOtp, verifyOtp } from "@/lib/auth-client";
import { API_URL, clientApi, errorMessage } from "@/lib/client-api";
import { richText } from "@/lib/rich-text";
import { AgreeTerms, AuthHeading, ConsentChecks, FormError, GoogleMark, OrDivider, Segmented, StepIndicator } from "./auth-ui";
import { EmailSignIn, EmailSignUp } from "./email-auth";

/** Moves focus to a field that appears after the user acts (next step, opened form). */
const focusOnMount = (el: HTMLElement | null) => el?.focus();

export type AuthTab = "phone" | "email";
export type EmailMode = "signin" | "signup";

type Step =
  | { kind: "start" }
  | { kind: "code"; phone: string; devCode: string | null }
  | { kind: "name" }
  /** Signed in, but the terms changed since they last agreed. */
  | { kind: "consent" }
  /** No account yet: agree first, then the account is created (by phone code or by Google). */
  | { kind: "newAccount"; via: "phone"; phone: string; code: string }
  | { kind: "newAccount"; via: "google" };

const RESEND_AFTER = 30;
const pretty = (phone: string) => `+91 ${phone.slice(3, 8)} ${phone.slice(8)}`;

/**
 * "Welcome to NEIKart" (phase1plan.md sign-in order): Continue with Google first, the passkey button under
 * it, then the mobile number (2-step code flow) or email tabs. A new account is only created after the
 * consent step, whichever way the person came in.
 */
export function SignIn({
  next,
  google,
  initialError,
  initialTab = "phone",
  initialMode = "signin",
  verified = false,
  needsName = false,
  needsConsent = false,
  googleNewAccount = false,
  turnstileSiteKey = null,
}: {
  next: string;
  google: boolean;
  /** Signed in already, but the terms changed since they last agreed. */
  needsConsent?: boolean;
  /** Back from Google with an address that has no NEIKart account yet. */
  googleNewAccount?: boolean;
  /** Cloudflare Turnstile before every code is sent (null → off). */
  turnstileSiteKey?: string | null;
  initialError?: string | null;
  initialTab?: AuthTab;
  initialMode?: EmailMode;
  verified?: boolean;
  /** Signed in already (e.g. by phone) but we don't know their name yet. */
  needsName?: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [tab, setTab] = useState<AuthTab>(initialTab);
  const [mode, setMode] = useState<EmailMode>(initialMode);
  const [step, setStep] = useState<Step>(
    needsName
      ? { kind: "name" }
      : needsConsent
        ? { kind: "consent" }
        : googleNewAccount
          ? { kind: "newAccount", via: "google" }
          : { kind: "start" },
  );
  const { getToken: turnstileToken, mount: turnstileMount } = useTurnstile(turnstileSiteKey);
  const codeForm = useRef<HTMLFormElement | null>(null);
  // Chrome on Android fills the code from the SMS and we submit it.
  useWebOtp(step.kind === "code", (code) => {
    const form = codeForm.current;
    const input = form?.elements.namedItem("code");
    if (!form || !(input instanceof HTMLInputElement)) return;
    input.value = code;
    form.requestSubmit();
  });
  const [error, setError] = useState<string | null>(initialError ?? null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentAt, setSentAt] = useState(0);
  const [now, setNow] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
    },
    [],
  );

  const startClock = () => {
    const start = Date.now();
    setSentAt(start);
    setNow(start);
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n - start > RESEND_AFTER * 1000 && timer.current) clearInterval(timer.current);
    }, 1000);
  };
  const waitLeft = Math.max(0, RESEND_AFTER - Math.floor((now - sentAt) / 1000));

  const finish = (offerPasskey = true) => {
    // After a code or Google sign-in, the next page offers "sign in faster next time" once.
    if (offerPasskey) markJustSignedIn();
    router.replace(next);
    router.refresh();
  };

  async function afterVerify(name: string | null, offerPasskey = true) {
    const me = await clientApi.account.me({});
    if (!name) setStep({ kind: "name" });
    else if (me?.consentRequired) setStep({ kind: "consent" });
    else finish(offerPasskey);
  }

  async function send(phone: string) {
    setBusy(true);
    setError(null);
    try {
      await sendOtp(phone, await turnstileToken());
      startClock();
      setStep({ kind: "code", phone, devCode: await devOtp(phone) });
    } catch (err) {
      setError(authErrorText(err, t));
    } finally {
      setBusy(false);
    }
  }

  async function onPhone(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const raw = String(new FormData(e.currentTarget).get("phone") ?? "");
    const phone = normalizeIndianMobile(raw);
    if (!phone) {
      setFieldError(t("web.auth.error.phoneInvalid"));
      return;
    }
    setFieldError(null);
    await send(phone);
  }

  async function onCode(e: FormEvent<HTMLFormElement>, phone: string) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code") ?? "").replace(/\D/g, "");
    if (code.length !== 6) {
      setFieldError(t("web.auth.error.codeDigits"));
      return;
    }
    setFieldError(null);
    setBusy(true);
    setError(null);
    try {
      const r = await verifyOtp(phone, code);
      if (r.consentRequired) {
        setStep({ kind: "newAccount", via: "phone", phone, code });
        return;
      }
      await afterVerify(r.user.name);
    } catch (err) {
      const msg = authErrorText(err, t);
      // Wrong or expired code belongs under the code field; anything else above the button.
      if (/code/i.test(errorMessage(err))) setFieldError(msg);
      else setError(msg);
    } finally {
      setBusy(false);
    }
  }

  async function onName(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("name") ?? "").trim();
    if (name.length < 2) {
      setFieldError(t("web.auth.error.nameRequired"));
      return;
    }
    setFieldError(null);
    setBusy(true);
    setError(null);
    try {
      await clientApi.account.updateName({ name });
      await afterVerify(name);
    } catch (err) {
      setError(authErrorText(err, t));
    } finally {
      setBusy(false);
    }
  }

  async function onConsent(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    if (!data.get("agree")) {
      setFieldError(t("web.auth.error.agreeRequired"));
      return;
    }
    setFieldError(null);
    setBusy(true);
    setError(null);
    try {
      await clientApi.account.acceptConsent({ channel: "web" });
      if (data.get("marketing")) await clientApi.account.setMarketing({ optIn: true });
      finish();
    } catch (err) {
      setError(authErrorText(err, t));
    } finally {
      setBusy(false);
    }
  }

  async function onNewAccount(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (step.kind !== "newAccount") return;
    const data = new FormData(e.currentTarget);
    if (!data.get("agree")) {
      setFieldError(t("web.auth.error.agreeRequired"));
      return;
    }
    const marketing = Boolean(data.get("marketing"));
    setFieldError(null);
    setBusy(true);
    setError(null);
    try {
      if (step.via === "google") {
        markJustSignedIn();
        await googleSignIn(next, { consent: true, marketing });
        return;
      }
      const r = await verifyOtp(step.phone, step.code, { acceptTerms: true, marketing });
      await afterVerify(r.user?.name ?? null);
    } catch (err) {
      setError(authErrorText(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {body()}
      {/* Cloudflare's invisible check lives here; it only shows itself if it needs a click. */}
      <div ref={turnstileMount} />
    </>
  );

  function body() {
    if (step.kind === "newAccount") {
      return (
        <div className="step-in flex flex-col gap-6">
          <AuthHeading
            eyebrow={
              step.via === "google"
                ? t("web.auth.googleContinue")
                : t("web.auth.newAccount.codeConfirmed")
            }
            title={t("web.auth.newAccount.title")}
            subtitle={
              step.via === "google"
                ? t("web.auth.newAccount.google")
                : t("web.auth.newAccount.phone")
            }
          />
          <form className="flex flex-col gap-4" onSubmit={onNewAccount} noValidate>
            <ConsentChecks error={fieldError} focusFirst />
            <FormError error={error} />
            <Button type="submit" size="lg" full loading={busy} className="mt-2">
              {step.via === "google" ? (
                <>
                  <GoogleMark /> {t("web.auth.newAccount.withGoogle")}
                </>
              ) : (
                t("web.auth.createAccount")
              )}
            </Button>
            <button
              type="button"
              onClick={() => {
                setStep({ kind: "start" });
                setError(null);
                setFieldError(null);
              }}
              className="self-center text-body-sm text-ink-2 underline underline-offset-2 hover:text-ink"
            >
              {t("web.auth.notNow")}
            </button>
          </form>
        </div>
      );
    }

    if (step.kind === "consent") {
      return (
        <div className="step-in flex flex-col gap-6">
          <AuthHeading title={t("web.auth.consent.title")} subtitle={t("web.auth.consent.body")} />
          <form className="flex flex-col gap-4" onSubmit={onConsent} noValidate>
            <label className="flex min-h-11 items-start gap-3 py-1 text-body-sm text-ink">
              <input
                type="checkbox"
                name="agree"
                required
                aria-invalid={!!fieldError || undefined}
                aria-describedby={fieldError ? "agree-error" : undefined}
                className="mt-0.5 size-5 shrink-0 accent-navy"
                ref={(el) => focusOnMount(el)}
              />
              <span>
                <AgreeTerms />
              </span>
            </label>
            {fieldError ? (
              <p id="agree-error" className="-mt-2 text-body-sm text-danger">
                {fieldError}
              </p>
            ) : null}
            <label className="flex min-h-11 items-start gap-3 py-1 text-body-sm text-ink-2">
              <input
                type="checkbox"
                name="marketing"
                className="mt-0.5 size-5 shrink-0 accent-navy"
              />
              <span>{t("web.auth.marketingOptIn")}</span>
            </label>
            <FormError error={error} />
            <Button type="submit" size="lg" full loading={busy} className="mt-2">
              {t("web.auth.continue")}
            </Button>
          </form>
        </div>
      );
    }

    if (step.kind === "name") {
      return (
        <div className="step-in flex flex-col gap-6">
          <AuthHeading
            eyebrow={t("web.auth.name.eyebrow")}
            title={t("web.auth.name.title")}
            subtitle={t("web.auth.name.body")}
          />
          <form className="flex flex-col gap-4" onSubmit={onName} noValidate>
            <Field id="name" label={t("web.auth.yourName")} error={fieldError}>
              <input
                id="name"
                name="name"
                autoComplete="name"
                required
                minLength={2}
                maxLength={60}
                aria-invalid={!!fieldError || undefined}
                aria-describedby={fieldError ? "name-error" : undefined}
                className={inputClass}
                ref={focusOnMount}
              />
            </Field>
            <FormError error={error} />
            <Button type="submit" size="lg" full loading={busy} className="mt-2">
              {t("web.auth.continue")}
            </Button>
          </form>
        </div>
      );
    }

    // Always shown. Until the Google keys are set on the server, it explains instead of failing.
    const googleBlock = (
      <>
        <Button
          variant="secondary"
          size="lg"
          full
          disabled={busy}
          onClick={async () => {
            if (!google) {
              setError(t("web.auth.googleOff"));
              return;
            }
            setBusy(true);
            try {
              markJustSignedIn();
              await googleSignIn(next);
            } catch (err) {
              setError(authErrorText(err, t));
              setBusy(false);
            }
          }}
        >
          <GoogleMark />
          {t("web.auth.googleContinue")}
        </Button>
        {/* Only where the browser supports passkeys; the account must have added one first. */}
        <PasskeySignInButton
          apiUrl={API_URL}
          icon={<Fingerprint size={20} aria-hidden />}
          disabled={busy}
          className="-mt-3"
          onError={setError}
          onSignedIn={() => {
            setBusy(true);
            clientApi.account
              .me({})
              .then((me) => afterVerify(me?.name ?? null, false))
              .catch((err: unknown) => {
                setError(authErrorText(err, t));
                setBusy(false);
              });
          }}
        />
        <OrDivider />
      </>
    );

    const terms = (
      <p className="text-caption text-ink-3">
        {richText(t("web.auth.byContinuing"), {
          terms: (
            <Link href="/legal/terms" className="text-ink-2 underline">
              {t("web.auth.terms")}
            </Link>
          ),
          privacy: (
            <Link href="/legal/privacy" className="text-ink-2 underline">
              {t("web.auth.privacyPolicy")}
            </Link>
          ),
        })}
      </p>
    );

    if (step.kind === "code") {
      return (
        <div key="code" className="step-in flex flex-col gap-6">
          <StepIndicator step={2} of={2} />
          <div>
            <h1 className="text-h1 font-semibold text-ink">{t("web.auth.code.title")}</h1>
            <p className="mt-1.5 text-body-sm text-ink-2">
              {richText(t("web.auth.code.sentTo"), {
                phone: (
                  <span className="font-medium whitespace-nowrap text-ink tabular-nums">
                    {pretty(step.phone)}
                  </span>
                ),
              })}{" "}
              <button
                type="button"
                onClick={() => {
                  setStep({ kind: "start" });
                  setError(null);
                  setFieldError(null);
                }}
                aria-label={t("web.auth.editPhone")}
                className="font-medium text-navy underline underline-offset-2 hover:no-underline"
              >
                {t("web.auth.edit")}
              </button>
            </p>
          </div>
          <form
            ref={codeForm}
            className="flex flex-col gap-4"
            onSubmit={(e) => onCode(e, step.phone)}
            noValidate
          >
            <Field id="code" label={t("web.auth.code.label")} error={fieldError}>
              <input
                id="code"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                ref={focusOnMount}
                aria-invalid={!!fieldError || undefined}
                aria-describedby={fieldError ? "code-error" : undefined}
                onInput={(e) => {
                  // Pasted "123 456" or "Your code is 123456" still works.
                  const v = e.currentTarget.value.replace(/\D/g, "").slice(0, 6);
                  if (v !== e.currentTarget.value) e.currentTarget.value = v;
                }}
                className={`${inputClass} h-14 text-center text-h2 tracking-[0.5em] tabular-nums`}
              />
            </Field>
            {step.devCode ? (
              <p className="flex gap-2 rounded-sm bg-info-subtle p-3 text-caption text-info">
                <Info size={16} aria-hidden className="mt-px shrink-0" />
                <span>
                  {richText(t("web.auth.code.dev"), {
                    code: <strong className="tabular-nums">{step.devCode}</strong>,
                  })}
                </span>
              </p>
            ) : null}
            <FormError error={error} />
            <Button type="submit" size="lg" full loading={busy} className="mt-2">
              {t("web.auth.code.verify")}
            </Button>
          </form>
          <p className="-mt-2 text-body-sm text-ink-2" aria-live="polite">
            {waitLeft > 0 ? (
              richText(t("web.auth.code.resendIn"), {
                seconds: <span className="tabular-nums">{waitLeft}</span>,
              })
            ) : (
              <>
                {t("web.auth.didntGetIt")}{" "}
                <button
                  type="button"
                  onClick={() => send(step.phone)}
                  disabled={busy}
                  className="font-medium text-navy underline underline-offset-2 hover:no-underline"
                >
                  {t("web.auth.sendNewCode")}
                </button>
              </>
            )}
          </p>
        </div>
      );
    }

    return (
      <div className="flex flex-col gap-6">
        <AuthHeading title={t("web.auth.welcome")} subtitle={t("web.auth.welcomeSub")} />

        {googleBlock}

        <Segmented
          label={t("web.auth.howContinue")}
          value={tab}
          onChange={(v) => {
            setTab(v);
            setError(null);
            setFieldError(null);
          }}
          options={[
            { value: "phone", label: t("web.auth.mobileNumber") },
            { value: "email", label: t("web.auth.email") },
          ]}
        />

        <div
          key={tab}
          role="tabpanel"
          aria-label={tab === "phone" ? t("web.auth.phonePanel") : t("web.auth.emailPanel")}
          className="tab-in flex flex-col gap-6"
        >
          {tab === "phone" ? (
            <>
              <StepIndicator step={1} of={2} />
              <form className="flex flex-col gap-4" onSubmit={onPhone} noValidate>
                <Field
                  id="phone"
                  label={t("web.auth.mobileNumber")}
                  error={fieldError}
                  hint={t("web.auth.phoneHint")}
                >
                  <div className="flex">
                    <span className="inline-flex h-11 items-center rounded-l-sm border border-r-0 border-control bg-sunken px-3 text-body text-ink-2">
                      +91
                    </span>
                    <input
                      id="phone"
                      name="phone"
                      type="tel"
                      inputMode="numeric"
                      autoComplete="tel-national"
                      maxLength={11}
                      required
                      aria-invalid={!!fieldError || undefined}
                      aria-describedby={fieldError ? "phone-error" : "phone-hint"}
                      className={`${inputClass} rounded-l-none tabular-nums`}
                    />
                  </div>
                </Field>
                <FormError error={error} />
                <Button type="submit" size="lg" full loading={busy} className="mt-2">
                  {t("web.auth.sendCode")}
                </Button>
              </form>
            </>
          ) : (
            <>
              <Segmented
                size="sm"
                label={t("web.auth.signInOrCreate")}
                value={mode}
                onChange={(m) => {
                  setMode(m);
                  setError(null);
                }}
                options={[
                  { value: "signin", label: t("account.signIn") },
                  { value: "signup", label: t("web.auth.createAccount") },
                ]}
              />
              <div key={mode} className="tab-in">
                {mode === "signin" ? (
                  <EmailSignIn next={next} verified={verified} embedded />
                ) : (
                  <EmailSignUp next={next} embedded />
                )}
              </div>
              <FormError error={error} />
            </>
          )}
        </div>

        {/* Create account has its own consent checkbox; don't say it twice. */}
        {tab === "email" && mode === "signup" ? null : (
          <div className="border-t border-line pt-4">{terms}</div>
        )}
      </div>
    );
  }
}
