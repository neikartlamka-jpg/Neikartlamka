"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Info, ShieldCheck } from "@phosphor-icons/react";
import type { StepUpPurpose, StepUpSent } from "@toumun/contracts";
import { useT } from "@toumun/i18n/react";
import { Button, cn, Field, inputClass } from "@toumun/ui-web";
import { authErrorText } from "@/lib/auth-client";
import { clientApi } from "@/lib/client-api";
import { richText } from "@/lib/rich-text";


const RESEND_AFTER = 30;

/**
 * "Confirm it's you" for sensitive changes (phase1plan.md step-up): sends a 6-digit code to the phone on the
 * account (or its email), then calls `onConfirm(code)`. Errors thrown by `onConfirm` show under the code.
 */
export function StepUp({
  purpose,
  intro,
  confirmLabel,
  confirmVariant = "primary",
  onConfirm,
  onCancel,
  children,
}: {
  purpose: StepUpPurpose;
  intro?: ReactNode;
  confirmLabel: string;
  confirmVariant?: "primary" | "danger";
  onConfirm: (code: string) => Promise<void>;
  onCancel?: () => void;
  /** Extra fields shown with the code (e.g. a new phone number). */
  children?: ReactNode;
}) {
  const t = useT();
  const [sent, setSent] = useState<StepUpSent | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
    },
    [],
  );

  async function send() {
    setBusy(true);
    setError(null);
    try {
      setSent(await clientApi.account.stepUpStart({ purpose }));
      setLeft(RESEND_AFTER);
      if (timer.current) clearInterval(timer.current);
      timer.current = setInterval(
        () =>
          setLeft((n) => {
            if (n <= 1 && timer.current) clearInterval(timer.current);
            return Math.max(0, n - 1);
          }),
        1000,
      );
    } catch (err) {
      setError(authErrorText(err, t));
    } finally {
      setBusy(false);
    }
  }

  async function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("stepup") ?? "").replace(/\D/g, "");
    if (code.length !== 6) {
      setError(t("web.auth.error.codeDigits"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(code);
    } catch (err) {
      setError(authErrorText(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 flex flex-col gap-3 rounded-sm bg-canvas p-3 ring-1 ring-line sm:p-4">
      <p className="flex items-start gap-2 text-body-sm text-ink-2">
        <ShieldCheck size={18} aria-hidden className="mt-px shrink-0 text-navy" />
        <span>{intro ?? t("web.auth.stepUp.intro")}</span>
      </p>
      {!sent ? (
        <>
          {error ? (
            <p role="alert" className="text-body-sm text-danger">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" loading={busy} onClick={send}>
              {t("web.auth.stepUp.send")}
            </Button>
            {onCancel ? (
              <Button type="button" variant="ghost" onClick={onCancel}>
                {t("common.cancel")}
              </Button>
            ) : null}
          </div>
        </>
      ) : (
        <form className="flex flex-col gap-3" onSubmit={confirm} noValidate>
          <p className="text-body-sm text-ink-2">
            {richText(
              sent.channel === "sms"
                ? t("web.auth.stepUp.sentSms")
                : t("web.auth.stepUp.sentEmail"),
              { to: <span className="font-medium text-ink tabular-nums">{sent.to}</span> },
            )}
          </p>
          {children}
          <Field id={`stepup-${purpose}`} label={t("web.auth.stepUp.label")} error={error}>
            <input
              id={`stepup-${purpose}`}
              name="stepup"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              aria-invalid={!!error || undefined}
              aria-describedby={error ? `stepup-${purpose}-error` : undefined}
              className={cn(inputClass, "max-w-48 text-center tracking-[0.4em] tabular-nums")}
            />
          </Field>
          {sent.devCode ? (
            <p className="flex gap-2 rounded-sm bg-info-subtle p-3 text-caption text-info">
              <Info size={16} aria-hidden className="mt-px shrink-0" />
              <span>
                {richText(t("web.auth.stepUp.dev"), {
                  code: <strong className="tabular-nums">{sent.devCode}</strong>,
                })}
              </span>
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant={confirmVariant} loading={busy}>
              {confirmLabel}
            </Button>
            {onCancel ? (
              <Button type="button" variant="ghost" onClick={onCancel}>
                {t("common.cancel")}
              </Button>
            ) : null}
          </div>
          <p className="text-caption text-ink-3" aria-live="polite">
            {left > 0 ? (
              richText(t("web.auth.stepUp.askAgainIn"), {
                seconds: <span className="tabular-nums">{left}</span>,
              })
            ) : (
              <button
                type="button"
                onClick={send}
                disabled={busy}
                className="font-medium text-navy underline underline-offset-2 hover:no-underline"
              >
                {t("web.auth.sendNewCode")}
              </button>
            )}
          </p>
        </form>
      )}
    </div>
  );
}
