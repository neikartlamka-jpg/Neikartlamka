"use client";

import { useRef, useState, type FormEvent } from "react";
import { Info, Phone as PhoneIcon } from "@phosphor-icons/react";
import { Button, Field, inputClass } from "@toumun/ui-web";
import { useTurnstile, useWebOtp } from "@toumun/ui-web/auth-guard";
import { normalizeIndianMobile } from "@toumun/utils/phone";
import { devOtp, sendOtp, verifyOtp } from "@/lib/auth-client";
import { useAuthOptions } from "@/lib/auth-options";
import { clientApi, errorMessageFor } from "@/lib/client-api";
import { richMessage } from "@/lib/rich-text";

import { useT } from "@toumun/i18n/react";

const focusOnMount = (el: HTMLElement | null) => el?.focus();

type Step = { kind: "phone" } | { kind: "code"; phone: string; devCode: string | null };

/**
 * Guest checkout, inline (phase1plan.md 9.2): phone + OTP right on the checkout page, no separate
 * sign-up page and no "what should we call you" step — the account's name comes from the address
 * form once it's saved. Terms acceptance is bundled into the same verify step (9.9).
 */
export function GuestAuthGate({ onReady }: { onReady: () => void }) {
  const t = useT();
  const errorMessage = errorMessageFor(t);
  const [step, setStep] = useState<Step>({ kind: "phone" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const agreeRef = useRef<HTMLInputElement>(null);
  const codeForm = useRef<HTMLFormElement>(null);
  const { getToken: turnstileToken, mount: turnstileMount } = useTurnstile(
    useAuthOptions().turnstileSiteKey,
  );
  // Chrome on Android reads the code from the SMS; we fill it in (they still tick the terms box themselves).
  useWebOtp(step.kind === "code", (code) => {
    const input = codeForm.current?.elements.namedItem("code");
    if (input instanceof HTMLInputElement) input.value = code;
  });

  async function onPhone(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const phone = normalizeIndianMobile(String(new FormData(e.currentTarget).get("phone") ?? ""));
    if (!phone) {
      setError(t("web.checkout.guest.phoneInvalid"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await sendOtp(phone, await turnstileToken());
      setStep({ kind: "code", phone, devCode: await devOtp(phone) });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function onCode(e: FormEvent<HTMLFormElement>, phone: string) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const code = String(data.get("code") ?? "").replace(/\D/g, "");
    if (code.length !== 6) {
      setError(t("web.checkout.guest.codeInvalid"));
      return;
    }
    if (!data.get("agree")) {
      setError(t("web.checkout.guest.agreeRequired"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // The box is ticked before the account exists, so a new number's account is created with the consent.
      await verifyOtp(phone, code, { acceptTerms: true });
      // An existing account whose terms changed since it last agreed.
      const me = await clientApi.account.me({});
      if (me?.consentRequired) await clientApi.account.acceptConsent({ channel: "web" });
      onReady();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const errorBox = error ? (
    <p role="alert" className="rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger">
      {error}
    </p>
  ) : null;

  return (
    <>
      {body()}
      <div ref={turnstileMount} />
    </>
  );

  function body() {
    if (step.kind === "code") {
      const pretty = `+91 ${step.phone.slice(3, 8)} ${step.phone.slice(8)}`;
      return (
        <form
          ref={codeForm}
          className="flex flex-col gap-4"
          onSubmit={(e) => onCode(e, step.phone)}
          noValidate
        >
          <p className="text-body-sm text-ink-2">
            {richMessage(t, "web.checkout.guest.codeSent", {
              phone: <span className="font-medium text-ink tabular-nums">{pretty}</span>,
            })}
          </p>
          <Field id="code" label={t("web.checkout.guest.codeLabel")}>
            <input
              id="code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              ref={focusOnMount}
              className={`${inputClass} h-13 text-center text-h2 tracking-[0.4em] tabular-nums`}
            />
          </Field>
          {step.devCode ? (
            <p className="flex gap-2 rounded-sm bg-info-subtle p-3 text-caption text-info">
              <Info size={16} aria-hidden className="mt-px shrink-0" />
              <span>
                {richMessage(t, "web.checkout.guest.devCode", {
                  code: <strong className="tabular-nums">{step.devCode}</strong>,
                })}
              </span>
            </p>
          ) : null}
          <label className="flex items-start gap-3 text-body-sm text-ink">
            <input
              type="checkbox"
              name="agree"
              required
              ref={agreeRef}
              className="mt-0.5 size-4 shrink-0"
            />
            <span>
              {richMessage(t, "web.checkout.guest.agree", {
                terms: (
                  <a
                    href="/legal/terms"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-ink underline"
                  >
                    {t("web.checkout.guest.termsOfUse")}
                  </a>
                ),
                privacy: (
                  <a
                    href="/legal/privacy"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-ink underline"
                  >
                    {t("web.checkout.guest.privacyNotice")}
                  </a>
                ),
              })}
            </span>
          </label>
          {errorBox}
          <Button type="submit" size="lg" full loading={busy}>
            {t("web.checkout.guest.verify")}
          </Button>
          <button
            type="button"
            onClick={() => setStep({ kind: "phone" })}
            className="text-body-sm text-ink-2 underline underline-offset-2 hover:text-ink"
          >
            {t("web.checkout.guest.changeNumber")}
          </button>
        </form>
      );
    }

    return (
      <form className="flex flex-col gap-4" onSubmit={onPhone} noValidate>
        <p className="text-body-sm text-ink-2">
          {t("web.checkout.guest.intro")}
        </p>
        <Field id="phone" label={t("web.checkout.guest.phoneLabel")}>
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
              className={`${inputClass} rounded-l-none tabular-nums`}
              ref={focusOnMount}
            />
          </div>
        </Field>
        {errorBox}
        <Button type="submit" size="lg" full loading={busy}>
          <PhoneIcon size={18} aria-hidden /> {t("web.checkout.guest.sendCode")}
        </Button>
      </form>
    );
  }
}
