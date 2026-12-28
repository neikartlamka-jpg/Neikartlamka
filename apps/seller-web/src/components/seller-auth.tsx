"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle,
  EnvelopeSimple,
  Eye,
  EyeSlash,
  Fingerprint,
  Info,
  PencilSimple,
} from "@phosphor-icons/react";
import { Button, buttonClass, cn, inputClass } from "@toumun/ui-web";
import { useTurnstile, useWebOtp } from "@toumun/ui-web/auth-guard";
import { markJustSignedIn, PasskeySignInButton } from "@toumun/ui-web/passkey";
import { normalizeIndianMobile } from "@toumun/utils/phone";
import {
  devOtp,
  googleSignIn,
  requestPasswordReset,
  resendVerification,
  resetPassword,
  sendOtp,
  signInEmail,
  signUpEmail,
  verifyOtp,
} from "@/lib/auth-client";
import { API_URL, clientApi, errorMessage } from "@/lib/client-api";
import { ts } from "@toumun/i18n/seller";
import { MIN_PASSWORD_LENGTH } from "@toumun/domain";

/*
 * Seller Hub sign-in, sign-up and password pages. One card, one left-aligned column:
 * title → subtitle → fields → primary button → secondary links. Errors sit under the field
 * they belong to. Motion: tabs cross-fade (150 ms), steps slide 12 px with a fade.
 */

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
const TERMS = `${SITE}/legal/terms`;
const PRIVACY = `${SITE}/legal/privacy`;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESEND_AFTER = 30;

export type Method = "mobile" | "email";
export type EmailMode = "signin" | "create";

/** Focuses a field once, when it appears. Stable identity, so it never re-fires on re-render. */
const focusOnMount = (el: HTMLElement | null) => el?.focus();

const withNext = (path: string, next: string) =>
  next && next !== "/" ? `${path}?next=${encodeURIComponent(next)}` : path;

const prettyPhone = (p: string) => `+91 ${p.slice(3, 8)} ${p.slice(8)}`;

/* Building blocks ------------------------------------------------------------------- */

type Err = { at: string; msg: string } | null;

/** Label above (with an optional item on the right of the label row), hint or error below. */
function AuthField({
  id,
  label,
  trailing,
  hint,
  error,
  children,
}: {
  id: string;
  label: ReactNode;
  trailing?: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-h-5 items-end justify-between gap-3">
        <label htmlFor={id} className="text-body-sm font-medium text-ink">
          {label}
        </label>
        {trailing}
      </div>
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-body-sm text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-body-sm text-ink-3">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** aria wiring for an input inside AuthField. */
const described = (id: string, err: Err, hint = false) => ({
  "aria-invalid": err?.at === id || undefined,
  "aria-describedby": err?.at === id ? `${id}-error` : hint ? `${id}-hint` : undefined,
});

function PasswordInput({
  id,
  autoComplete,
  err,
  hint,
}: {
  id: string;
  autoComplete: string;
  err: Err;
  hint?: boolean;
}) {
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        name={id}
        type={shown ? "text" : "password"}
        autoComplete={autoComplete}
        required
        maxLength={128}
        {...described(id, err, hint)}
        className={cn(inputClass, "pr-12")}
      />
      <button
        type="button"
        onClick={() => setShown((s) => !s)}
        aria-label={shown ? ts("seller.auth.hidePassword") : ts("seller.auth.showPassword")}
        aria-pressed={shown}
        className="absolute inset-y-0 right-0 inline-flex w-11 items-center justify-center rounded-r-sm text-ink-3 hover:text-ink"
      >
        {shown ? <EyeSlash size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
      </button>
    </div>
  );
}

/**
 * A two-option segmented control (tabs). The selected pill slides between the halves;
 * arrow keys move between options, as for any tab list.
 */
function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  controls,
  size = "md",
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  controls: string;
  size?: "md" | "sm";
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const index = options.findIndex((o) => o.value === value);
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = (i + d + options.length) % options.length;
    onChange(options[n]!.value);
    refs.current[n]?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label={label}
      // md: a filled pill (how you sign in). sm: quieter underline tabs (what you do with email),
      // so the two controls never look like the same thing stacked twice.
      className={cn(
        "relative grid grid-cols-2",
        size === "md" ? "h-12 rounded-sm bg-sunken p-1" : "h-11 border-b border-line",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute transition-transform duration-200 ease-out-strong",
          size === "md"
            ? "inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-xs bg-surface shadow-e1"
            : "-bottom-px left-0 h-0.5 w-1/2 rounded-full bg-navy",
        )}
        style={{ transform: `translateX(${index * 100}%)` }}
      />
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="tab"
          id={`${controls}-tab-${o.value}`}
          aria-selected={o.value === value}
          aria-controls={controls}
          tabIndex={o.value === value ? 0 : -1}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => onKey(e, i)}
          className={cn(
            "relative z-[1] rounded-xs text-body-sm transition-colors duration-150",
            o.value === value
              ? size === "md"
                ? "font-medium text-ink"
                : "font-semibold text-navy"
              : "font-medium text-ink-2 hover:text-ink",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Divider() {
  return (
    <div className="my-6 flex items-center gap-3 text-caption text-ink-3" role="separator">
      <span className="h-px flex-1 bg-line" /> {ts("seller.auth.or")} <span className="h-px flex-1 bg-line" />
    </div>
  );
}

function GoogleButton({
  next,
  onError,
  enabled,
}: {
  next: string;
  onError: (m: string) => void;
  /** False until the Google keys are set on the server: the button explains instead of failing. */
  enabled: boolean;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="secondary"
      size="lg"
      full
      loading={busy}
      disabled={busy}
      onClick={async () => {
        if (!enabled) {
          onError(ts("seller.auth.googleOffWeb"));
          return;
        }
        setBusy(true);
        try {
          markJustSignedIn();
          await googleSignIn(next);
        } catch (err) {
          onError(errorMessage(err));
          setBusy(false);
        }
      }}
    >
      {busy ? null : (
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5">
          <path
            fill="#4285F4"
            d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.7z"
          />
          <path
            fill="#34A853"
            d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24z"
          />
          <path
            fill="#FBBC05"
            d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.3a12 12 0 0 0 0 10.8l4-3.1z"
          />
          <path
            fill="#EA4335"
            d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9z"
          />
        </svg>
      )}
      {ts("seller.auth.continueWithGoogle")}
    </Button>
  );
}

/**
 * "Before we create your account": the terms and privacy notice, accepted with an unticked checkbox
 * (phase1plan.md 9.9), plus the separate, optional marketing choice. Shown before a phone number or a
 * Google address that has no account yet becomes one.
 */
function ConsentStep({
  title = ts("seller.auth.createYourAccount"),
  subtitle,
  busy,
  error,
  submitLabel = ts("seller.auth.agreeAndContinue"),
  onAgree,
  onBack,
}: {
  title?: string;
  subtitle: ReactNode;
  busy: boolean;
  error: string | null;
  submitLabel?: string;
  onAgree: (marketing: boolean) => void;
  onBack?: () => void;
}) {
  const [missing, setMissing] = useState(false);
  return (
    <div className="auth-step">
      <h1 className="text-h1 font-semibold text-ink outline-none" tabIndex={-1} ref={focusOnMount}>
        {title}
      </h1>
      <p className="mt-1 text-body-sm text-ink-2">{subtitle}</p>
      <form
        className="mt-6 flex flex-col gap-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          if (!data.get("agree")) return setMissing(true);
          setMissing(false);
          onAgree(Boolean(data.get("marketing")));
        }}
      >
        <div className="flex flex-col gap-2">
          <label className="flex min-h-11 items-start gap-3 py-1 text-body-sm text-ink">
            <input
              type="checkbox"
              name="agree"
              required
              aria-invalid={missing || undefined}
              aria-describedby={missing ? "consent-error" : undefined}
              className="mt-0.5 size-5 shrink-0 accent-navy"
            />
            <span>
              {ts("seller.auth.agreePrefix")}{" "}
              <a
                href={TERMS}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2"
              >
                {ts("seller.auth.terms")}
              </a>{" "}
              {ts("seller.auth.agreeAnd")}{" "}
              <a
                href={PRIVACY}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2"
              >
                {ts("seller.auth.privacy")}
              </a>
              {ts("seller.auth.sentenceEnd")}
            </span>
          </label>
          {missing ? (
            <p id="consent-error" role="alert" className="text-body-sm text-danger">
              {ts("seller.auth.errorAgree")}
            </p>
          ) : null}
        </div>
        <label className="flex min-h-11 items-start gap-3 py-1 text-body-sm text-ink-2">
          <input type="checkbox" name="marketing" className="mt-0.5 size-5 shrink-0 accent-navy" />
          <span>{ts("seller.auth.marketingWeb")}</span>
        </label>
        {error ? (
          <p role="alert" className="text-body-sm text-danger">
            {error}
          </p>
        ) : null}
        <Button type="submit" size="lg" full loading={busy}>
          {submitLabel}
        </Button>
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            className={cn(textLink, "inline-flex h-11 items-center self-start")}
          >
            {ts("seller.common.back")}
          </button>
        ) : null}
      </form>
    </div>
  );
}

/** A finished state: "Check your inbox", "Password changed"… Icon, title, text, then actions. */
function Notice({
  tone = "navy",
  title,
  children,
  actions,
  focus = true,
}: {
  tone?: "navy" | "success";
  title: string;
  children: ReactNode;
  actions?: ReactNode;
  /** Move focus to the title (after an action). Off when the page opens on this state. */
  focus?: boolean;
}) {
  return (
    <div className="auth-step">
      <span
        className={cn(
          "inline-flex size-12 items-center justify-center rounded-full",
          tone === "success" ? "bg-success-subtle text-success" : "bg-navy-subtle text-navy",
        )}
      >
        {tone === "success" ? (
          <CheckCircle size={24} weight="fill" aria-hidden />
        ) : (
          <EnvelopeSimple size={24} aria-hidden />
        )}
      </span>
      <h1
        className="mt-4 text-h1 font-semibold text-ink outline-none"
        tabIndex={-1}
        ref={focus ? focusOnMount : undefined}
      >
        {title}
      </h1>
      <div className="mt-2 text-body-sm text-ink-2">{children}</div>
      {actions ? <div className="mt-6 flex flex-col gap-3">{actions}</div> : null}
    </div>
  );
}

const textLink = "font-medium text-navy underline underline-offset-2 hover:no-underline";

/* Entry: Sign in to Seller Hub ------------------------------------------------------ */

export function SellerAuth({
  next,
  google,
  turnstileSiteKey = null,
  googleConsent = false,
  method: initialMethod = "mobile",
  emailMode: initialMode = "signin",
  verified = false,
  initialError = null,
}: {
  next: string;
  google: boolean;
  /** Invisible Cloudflare Turnstile before a code is sent or an account is created (null → off). */
  turnstileSiteKey?: string | null;
  /** Back from Google with an address that has no account yet: ask for consent, then sign up. */
  googleConsent?: boolean;
  method?: Method;
  emailMode?: EmailMode;
  verified?: boolean;
  initialError?: string | null;
}) {
  const [method, setMethod] = useState<Method>(initialMethod);
  const [mode, setMode] = useState<EmailMode>(initialMode);
  /** Set while a step after the first is showing (code, name, inbox): hides tabs and Google. */
  const [deep, setDeep] = useState(false);
  const [topError, setTopError] = useState<string | null>(initialError);
  const [askGoogleConsent, setAskGoogleConsent] = useState(googleConsent);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleErr, setGoogleErr] = useState<string | null>(null);
  const { getToken: getTurnstileToken, mount: turnstileRef } = useTurnstile(turnstileSiteKey);
  const panelId = useId();
  const router = useRouter();

  // Keep the address in step with what is on screen, so refresh and sharing land on the same view.
  useEffect(() => {
    const path = method === "mobile" ? "/signin" : mode === "create" ? "/signup" : "/signin/email";
    const url = withNext(path, next);
    if (window.location.pathname + window.location.search !== url)
      window.history.replaceState(window.history.state, "", url);
  }, [method, mode, next]);

  if (askGoogleConsent) {
    return (
      <ConsentStep
        subtitle={ts("seller.auth.googleConsentSubtitle")}
        submitLabel={ts("seller.auth.agreeAndContinueGoogle")}
        busy={googleBusy}
        error={googleErr}
        onAgree={async (marketing) => {
          setGoogleBusy(true);
          setGoogleErr(null);
          try {
            markJustSignedIn();
            await googleSignIn(next, { marketing });
          } catch (err) {
            setGoogleErr(errorMessage(err));
            setGoogleBusy(false);
          }
        }}
        onBack={() => setAskGoogleConsent(false)}
      />
    );
  }

  return (
    <div>
      {/* Turnstile lives here; it only shows itself if Cloudflare needs a click. */}
      <div ref={turnstileRef} />
      {deep ? null : (
        <>
          <h1 className="text-h1 font-semibold text-ink">{ts("seller.auth.signInTitle")}</h1>
          <p className="mt-1 text-body-sm text-ink-2">
            {ts("seller.auth.signInSubtitle")}
          </p>
          {topError ? (
            <p
              role="alert"
              className="mt-4 rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
            >
              {topError}
            </p>
          ) : null}
          {/* Sign-in order (phase1plan.md): Google first, then the mobile number, then other ways. */}
          <div className="mt-6">
            <GoogleButton next={next} onError={setTopError} enabled={google} />
            {/* Only where the browser supports passkeys; the account must have added one first. */}
            <PasskeySignInButton
              apiUrl={API_URL}
              icon={<Fingerprint size={20} aria-hidden />}
              className="mt-2"
              onError={setTopError}
              onSignedIn={() => {
                router.replace(next);
                router.refresh();
              }}
            />
          </div>
          <Divider />
          <div>
            <Segmented
              label={ts("seller.auth.signInWith")}
              controls={panelId}
              value={method}
              onChange={(m) => {
                setMethod(m);
                setTopError(null);
              }}
              options={[
                { value: "mobile", label: ts("seller.auth.mobileNumber") },
                { value: "email", label: ts("seller.auth.email") },
              ]}
            />
          </div>
        </>
      )}

      <div
        id={panelId}
        role="tabpanel"
        aria-labelledby={`${panelId}-tab-${method}`}
        className={deep ? "" : "mt-6"}
      >
        {method === "mobile" ? (
          <div key="mobile" className="auth-fade">
            <MobileFlow next={next} onDeep={setDeep} getTurnstileToken={getTurnstileToken} />
          </div>
        ) : (
          <div key="email" className="auth-fade">
            <EmailFlow
              next={next}
              mode={mode}
              onMode={setMode}
              onDeep={setDeep}
              verified={verified}
              getTurnstileToken={getTurnstileToken}
            />
          </div>
        )}
      </div>

      {deep ? null : (
        <>
          <p className="mt-6 border-t border-line pt-5 text-body-sm text-ink-2">
            {method === "email" && mode === "create" ? (
              <>
                {ts("seller.auth.alreadyHaveAccount")}{" "}
                <button type="button" onClick={() => setMode("signin")} className={textLink}>
                  {ts("seller.auth.signIn")}
                </button>
              </>
            ) : (
              <>
                <span className="font-semibold text-ink">{ts("seller.auth.newToNeikart")}</span>{" "}
                {ts("seller.auth.newToNeikartBody")}
                {method === "email" ? (
                  <>
                    {" "}
                    <button type="button" onClick={() => setMode("create")} className={textLink}>
                      {ts("seller.auth.createAnAccount")}
                    </button>
                  </>
                ) : null}
              </>
            )}
          </p>
        </>
      )}
    </div>
  );
}

/* Mobile: Step 1 number → Step 2 code (→ name, first time only) ----------------------- */

type MobileStep =
  | { kind: "phone" }
  | { kind: "code"; phone: string; devCode: string | null; dir: 1 | -1 }
  | { kind: "consent"; phone: string; code: string }
  | { kind: "name" };

function StepLabel({ n, of }: { n: number; of: number }) {
  return (
    <p className="tracking-wide mb-3 text-caption font-medium text-ink-3 uppercase">
      {ts("seller.auth.stepOf", { step: n, total: of })}
    </p>
  );
}

function MobileFlow({
  next,
  onDeep,
  getTurnstileToken,
}: {
  next: string;
  onDeep: (deep: boolean) => void;
  getTurnstileToken: () => Promise<string | undefined>;
}) {
  const router = useRouter();
  const codeForm = useRef<HTMLFormElement | null>(null);
  const [step, setStep] = useState<MobileStep>({ kind: "phone" });
  const [phoneValue, setPhoneValue] = useState("");
  const [err, setErr] = useState<Err>(null);
  const [busy, setBusy] = useState(false);
  const [sentAt, setSentAt] = useState(0);
  const [now, setNow] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!sentAt) return;
    const t = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n - sentAt > RESEND_AFTER * 1000) clearInterval(t);
    }, 1000);
    return () => clearInterval(t);
  }, [sentAt]);
  const waitLeft = Math.max(0, RESEND_AFTER - Math.floor((now - sentAt) / 1000));

  const go = (s: MobileStep) => {
    setStep(s);
    onDeep(s.kind !== "phone");
  };

  async function send(phone: string, again = false) {
    setBusy(true);
    setErr(null);
    setNotice(null);
    try {
      await sendOtp(phone, await getTurnstileToken());
      const t = Date.now();
      setSentAt(t);
      setNow(t);
      go({ kind: "code", phone, devCode: await devOtp(phone), dir: 1 });
      if (again) setNotice(ts("seller.auth.sentNewCode"));
    } catch (e) {
      setErr({ at: again ? "code" : "phone", msg: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  async function onPhone(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const phone = normalizeIndianMobile(phoneValue);
    if (!phone)
      return setErr({
        at: "phone",
        msg: ts("seller.auth.phoneInvalidWeb"),
      });
    await send(phone);
  }

  async function onCode(e: FormEvent<HTMLFormElement>, phone: string) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code") ?? "").replace(/\D/g, "");
    if (code.length !== 6) return setErr({ at: "code", msg: ts("seller.auth.codeIncomplete") });
    setBusy(true);
    setErr(null);
    try {
      const r = await verifyOtp(phone, code);
      // A new number: nothing is created until the terms are accepted.
      if (r.consentRequired) {
        go({ kind: "consent", phone, code });
        setBusy(false);
      } else afterVerified(r.user.name);
    } catch (e2) {
      setErr({ at: "code", msg: errorMessage(e2) });
      setBusy(false);
    }
  }

  function afterVerified(name: string) {
    if (!name) {
      go({ kind: "name" });
      setBusy(false);
    } else {
      markJustSignedIn();
      router.replace(next);
      router.refresh();
    }
  }

  async function onConsent(phone: string, code: string, marketing: boolean) {
    setBusy(true);
    setErr(null);
    try {
      const r = await verifyOtp(phone, code, { marketing });
      if (r.consentRequired) throw new Error(ts("seller.auth.errorAgreeTerms"));
      afterVerified(r.user.name);
    } catch (e2) {
      setErr({ at: "consent", msg: errorMessage(e2) });
      setBusy(false);
    }
  }

  // Chrome on Android reads the code from the SMS and fills it in.
  useWebOtp(step.kind === "code", (code) => {
    const input = codeForm.current?.elements.namedItem("code");
    if (input instanceof HTMLInputElement) {
      input.value = code;
      codeForm.current?.requestSubmit();
    }
  });

  async function onName(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("name") ?? "").trim();
    if (name.length < 2) return setErr({ at: "name", msg: ts("seller.auth.errorName") });
    setBusy(true);
    setErr(null);
    try {
      await clientApi.account.updateName({ name });
      markJustSignedIn();
      router.replace(next);
      router.refresh();
    } catch (e2) {
      setErr({ at: "name", msg: errorMessage(e2) });
      setBusy(false);
    }
  }

  if (step.kind === "consent") {
    return (
      <ConsentStep
        subtitle={
          <>
            <span className="font-medium whitespace-nowrap text-ink tabular-nums">
              {prettyPhone(step.phone)}
            </span>{" "}
            {ts("seller.auth.phoneIsNew")}
          </>
        }
        busy={busy}
        error={err?.at === "consent" ? err.msg : null}
        onAgree={(marketing) => onConsent(step.phone, step.code, marketing)}
        onBack={() => {
          setErr(null);
          go({ kind: "phone" });
        }}
      />
    );
  }

  if (step.kind === "name") {
    return (
      <div key="name" className="auth-step">
        <h1 className="text-h1 font-semibold text-ink">{ts("seller.auth.oneLastThing")}</h1>
        <p className="mt-1 text-body-sm text-ink-2">
          {ts("seller.auth.nameWhy")}
        </p>
        <form className="mt-6 flex flex-col gap-5" onSubmit={onName} noValidate>
          <AuthField id="name" label={ts("seller.auth.yourName")} error={err?.at === "name" ? err.msg : null}>
            <input
              id="name"
              name="name"
              autoComplete="name"
              required
              minLength={2}
              maxLength={60}
              ref={focusOnMount}
              {...described("name", err)}
              className={inputClass}
            />
          </AuthField>
          <Button type="submit" size="lg" full loading={busy}>
            {ts("seller.common.continue")}
          </Button>
        </form>
      </div>
    );
  }

  if (step.kind === "code") {
    return (
      <div key="code" className="auth-step">
        <StepLabel n={2} of={2} />
        <h1 className="text-h1 font-semibold text-ink">{ts("seller.auth.enterTheCode")}</h1>
        <p className="mt-1 text-body-sm text-ink-2">
          {ts("seller.auth.codeSentToPrefix")}{" "}
          <span className="font-medium whitespace-nowrap text-ink tabular-nums">
            {prettyPhone(step.phone)}
          </span>
          {ts("seller.auth.sentenceEnd")}{" "}
          <button
            type="button"
            onClick={() => {
              setErr(null);
              setNotice(null);
              go({ kind: "phone" });
            }}
            className="-my-3 inline-flex items-center gap-1 rounded-xs py-3 font-medium text-navy hover:underline"
          >
            <PencilSimple size={14} aria-hidden /> {ts("seller.common.edit")}
            <span className="sr-only"> {ts("seller.auth.mobileNumberSr")}</span>
          </button>
        </p>
        <form
          ref={codeForm}
          className="mt-6 flex flex-col gap-5"
          onSubmit={(e) => onCode(e, step.phone)}
          noValidate
        >
          <AuthField id="code" label={ts("seller.auth.codeLabel")} error={err?.at === "code" ? err.msg : null}>
            <input
              id="code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={6}
              required
              ref={focusOnMount}
              {...described("code", err)}
              onPaste={(e) => {
                // Accept a pasted SMS line or "123 456": keep the first 6 digits.
                const digits = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
                if (digits) {
                  e.preventDefault();
                  e.currentTarget.value = digits;
                  if (digits.length === 6) e.currentTarget.form?.requestSubmit();
                }
              }}
              onInput={(e) => {
                const el = e.currentTarget;
                const digits = el.value.replace(/\D/g, "").slice(0, 6);
                if (digits !== el.value) el.value = digits;
              }}
              className={cn(
                inputClass,
                "h-14 text-center text-h2 font-semibold tracking-[0.5em] tabular-nums",
              )}
            />
          </AuthField>
          {step.devCode ? (
            <p className="flex gap-2 rounded-sm bg-info-subtle p-3 text-caption text-info">
              <Info size={16} aria-hidden className="mt-px shrink-0" />
              <span>
                {ts("seller.auth.devCodeWeb")}{" "}
                <strong className="tabular-nums">{step.devCode}</strong>
                {ts("seller.auth.sentenceEnd")}
              </span>
            </p>
          ) : null}
          <Button type="submit" size="lg" full loading={busy}>
            {ts("seller.auth.verifyAndSignIn")}
          </Button>
        </form>
        <div className="mt-4 flex min-h-11 items-center justify-center text-body-sm text-ink-2">
          {waitLeft > 0 ? (
            <span className="tabular-nums">
              {ts("seller.auth.resendInWeb", { seconds: String(waitLeft).padStart(2, "0") })}
            </span>
          ) : (
            <button
              type="button"
              onClick={() => send(step.phone, true)}
              disabled={busy}
              className={cn(textLink, "inline-flex h-11 items-center")}
            >
              {ts("seller.auth.resendCode")}
            </button>
          )}
        </div>
        <p aria-live="polite" className="sr-only">
          {notice}
        </p>
        {notice ? <p className="text-center text-caption text-success">{notice}</p> : null}
      </div>
    );
  }

  return (
    <div key="phone" className={sentAt ? "auth-step-back" : undefined}>
      <StepLabel n={1} of={2} />
      <form className="flex flex-col gap-5" onSubmit={onPhone} noValidate>
        <AuthField
          id="phone"
          label={ts("seller.auth.mobileNumber")}
          hint={ts("seller.auth.phoneHintWeb")}
          error={err?.at === "phone" ? err.msg : null}
        >
          <div className="flex">
            <span className="inline-flex h-11 items-center rounded-l-sm border border-r-0 border-control bg-sunken px-3 text-body text-ink-2 tabular-nums">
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
              value={phoneValue}
              onChange={(e) => setPhoneValue(e.target.value)}
              ref={sentAt ? focusOnMount : undefined}
              {...described("phone", err, true)}
              className={cn(inputClass, "rounded-l-none tabular-nums")}
            />
          </div>
        </AuthField>
        <Button type="submit" size="lg" full loading={busy}>
          {ts("seller.auth.sendCode")}
        </Button>
      </form>
    </div>
  );
}

/* Email: [Sign in] [Create account], switched in place ---------------------------------- */

function EmailFlow({
  next,
  mode,
  onMode,
  onDeep,
  verified,
  getTurnstileToken,
}: {
  next: string;
  mode: EmailMode;
  onMode: (m: EmailMode) => void;
  onDeep: (deep: boolean) => void;
  verified: boolean;
  getTurnstileToken: () => Promise<string | undefined>;
}) {
  const router = useRouter();
  const [err, setErr] = useState<Err>(null);
  const [busy, setBusy] = useState(false);
  const [inbox, setInbox] = useState<{ email: string; why: "created" | "unverified" } | null>(null);
  const [resent, setResent] = useState(false);
  const [resendErr, setResendErr] = useState<string | null>(null);
  const formId = useId();

  const callbackURL = () =>
    `${window.location.origin}/signin/email?verified=1${next && next !== "/" ? `&next=${encodeURIComponent(next)}` : ""}`;

  const showInbox = (email: string, why: "created" | "unverified") => {
    setInbox({ email, why });
    setResent(false);
    setResendErr(null);
    onDeep(true);
  };

  async function onSignIn(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const email = String(data.get("email") ?? "").trim();
    const password = String(data.get("password") ?? "");
    if (!EMAIL_RE.test(email))
      return setErr({ at: "email", msg: ts("seller.auth.emailInvalidExample") });
    if (!password) return setErr({ at: "password", msg: ts("seller.auth.errorPasswordMissing") });
    setBusy(true);
    setErr(null);
    try {
      await signInEmail(email, password);
      markJustSignedIn();
      router.replace(next);
      router.refresh();
    } catch (e2) {
      const msg = errorMessage(e2);
      setBusy(false);
      if (/confirm your email/i.test(msg)) return showInbox(email, "unverified");
      setErr({
        at: /too many/i.test(msg)
          ? "password"
          : /email/i.test(msg) && !/password/i.test(msg)
            ? "email"
            : "password",
        msg,
      });
    }
  }

  async function onCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    const email = String(data.get("email") ?? "")
      .trim()
      .toLowerCase();
    const password = String(data.get("password") ?? "");
    if (name.length < 2) return setErr({ at: "name", msg: ts("seller.auth.errorName") });
    if (!EMAIL_RE.test(email))
      return setErr({ at: "email", msg: ts("seller.auth.emailInvalidExample") });
    if (password.length < MIN_PASSWORD_LENGTH) return setErr({ at: "password", msg: ts("seller.auth.errorPasswordShort") });
    if (!data.get("agree"))
      return setErr({
        at: "agree",
        msg: ts("seller.auth.errorAgree"),
      });
    setBusy(true);
    setErr(null);
    try {
      await signUpEmail({
        name,
        email,
        password,
        callbackURL: callbackURL(),
        turnstileToken: await getTurnstileToken(),
      });
      showInbox(email, "created");
    } catch (e2) {
      const msg = errorMessage(e2);
      setErr({ at: /account with this email|email/i.test(msg) ? "email" : "password", msg });
    } finally {
      setBusy(false);
    }
  }

  if (inbox) {
    return (
      <Notice
        title={ts("seller.auth.checkInbox")}
        actions={
          <>
            <Button
              variant="secondary"
              size="lg"
              full
              disabled={resent}
              onClick={async () => {
                try {
                  await resendVerification(inbox.email, callbackURL());
                  setResent(true);
                } catch (e2) {
                  setResendErr(errorMessage(e2));
                }
              }}
            >
              {resent ? ts("seller.auth.linkSentAgain") : ts("seller.auth.sendLinkAgain")}
            </Button>
            {resendErr ? (
              <p role="alert" className="text-body-sm text-danger">
                {resendErr}
              </p>
            ) : null}
            <button
              type="button"
              className={cn(textLink, "inline-flex h-11 items-center self-start")}
              onClick={() => {
                setInbox(null);
                onMode("signin");
                onDeep(false);
              }}
            >
              {ts("seller.auth.backToSignIn")}
            </button>
          </>
        }
      >
        {inbox.why === "created"
          ? ts("seller.auth.almostReady")
          : ts("seller.auth.notConfirmedYet")}{" "}
        {ts("seller.auth.weSentLinkTo")}{" "}
        <span className="font-medium [overflow-wrap:anywhere] text-ink">{inbox.email}</span>
        {ts("seller.auth.inboxAfter")}
      </Notice>
    );
  }

  const switchMode = (m: EmailMode) => {
    setErr(null);
    onMode(m);
  };

  return (
    <div>
      <Segmented
        label={ts("seller.auth.email")}
        size="sm"
        controls={formId}
        value={mode}
        onChange={switchMode}
        options={[
          { value: "signin", label: ts("seller.auth.signIn") },
          { value: "create", label: ts("seller.auth.createAccount") },
        ]}
      />
      {verified && mode === "signin" ? (
        <p className="mt-4 flex items-center gap-2 rounded-sm bg-success-subtle px-3 py-2.5 text-body-sm text-success">
          <CheckCircle size={18} weight="fill" aria-hidden />{" "}
          {ts("seller.auth.emailConfirmedSignIn")}
        </p>
      ) : null}
      <div
        id={formId}
        key={mode}
        role="tabpanel"
        aria-labelledby={`${formId}-tab-${mode}`}
        className="auth-fade mt-5"
      >
        {mode === "signin" ? (
          <form className="flex flex-col gap-5" onSubmit={onSignIn} noValidate>
            <AuthField id="email" label={ts("seller.auth.email")} error={err?.at === "email" ? err.msg : null}>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                inputMode="email"
                required
                {...described("email", err)}
                className={inputClass}
              />
            </AuthField>
            <AuthField
              id="password"
              label={ts("seller.auth.password")}
              trailing={
                <Link
                  href={withNext("/forgot-password", next)}
                  className="-my-3 rounded-xs py-3 text-body-sm font-medium text-navy hover:underline"
                >
                  {ts("seller.auth.forgotPassword")}
                </Link>
              }
              error={err?.at === "password" ? err.msg : null}
            >
              <PasswordInput id="password" autoComplete="current-password" err={err} />
            </AuthField>
            <Button type="submit" size="lg" full loading={busy}>
              {ts("seller.auth.signIn")}
            </Button>
          </form>
        ) : (
          <form className="flex flex-col gap-5" onSubmit={onCreate} noValidate>
            <AuthField id="name" label={ts("seller.auth.yourName")} error={err?.at === "name" ? err.msg : null}>
              <input
                id="name"
                name="name"
                autoComplete="name"
                required
                minLength={2}
                maxLength={60}
                {...described("name", err)}
                className={inputClass}
              />
            </AuthField>
            <AuthField id="email" label={ts("seller.auth.email")} error={err?.at === "email" ? err.msg : null}>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                inputMode="email"
                required
                {...described("email", err)}
                className={inputClass}
              />
            </AuthField>
            <AuthField
              id="password"
              label={ts("seller.auth.password")}
              hint={ts("seller.auth.passwordHint")}
              error={err?.at === "password" ? err.msg : null}
            >
              <PasswordInput id="password" autoComplete="new-password" err={err} hint />
            </AuthField>
            <div className="flex flex-col gap-2">
              <label className="flex min-h-11 items-start gap-3 py-1 text-body-sm text-ink">
                <input
                  type="checkbox"
                  name="agree"
                  required
                  {...described("agree", err)}
                  className="mt-0.5 size-5 shrink-0 accent-navy"
                />
                <span>
                  {ts("seller.auth.agreePrefix")}{" "}
                  <a
                    href={TERMS}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline underline-offset-2"
                  >
                    {ts("seller.auth.terms")}
                  </a>{" "}
                  {ts("seller.auth.agreeAnd")}{" "}
                  <a
                    href={PRIVACY}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline underline-offset-2"
                  >
                    {ts("seller.auth.privacy")}
                  </a>
                  {ts("seller.auth.sentenceEnd")}
                </span>
              </label>
              {err?.at === "agree" ? (
                <p id="agree-error" role="alert" className="text-body-sm text-danger">
                  {err.msg}
                </p>
              ) : null}
            </div>
            <Button type="submit" size="lg" full loading={busy}>
              {ts("seller.auth.createAccount")}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}

/* Forgot and reset password: the same card ---------------------------------------------- */

export function ForgotPasswordCard({ next }: { next: string }) {
  const [err, setErr] = useState<Err>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const back = withNext("/signin/email", next);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "")
      .trim()
      .toLowerCase();
    if (!EMAIL_RE.test(email))
      return setErr({ at: "email", msg: ts("seller.auth.emailInvalidExample") });
    setBusy(true);
    setErr(null);
    try {
      await requestPasswordReset(email, `${window.location.origin}/reset-password`);
      setSentTo(email);
    } catch (e2) {
      setErr({ at: "email", msg: errorMessage(e2) });
    } finally {
      setBusy(false);
    }
  }

  if (sentTo) {
    return (
      <Notice
        title={ts("seller.auth.checkInbox")}
        actions={
          <Link
            href={back}
            className={buttonClass({ variant: "secondary", size: "lg", full: true })}
          >
            {ts("seller.auth.backToSignIn")}
          </Link>
        }
      >
        {ts("seller.auth.resetSentIf")}{" "}
        <span className="font-medium [overflow-wrap:anywhere] text-ink">{sentTo}</span>{" "}
        {ts("seller.auth.resetSentAfter")}
      </Notice>
    );
  }

  return (
    <div className="auth-step">
      <h1 className="text-h1 font-semibold text-ink">{ts("seller.auth.resetTitle")}</h1>
      <p className="mt-1 text-body-sm text-ink-2">
        {ts("seller.auth.resetSubtitleWeb")}
      </p>
      <form className="mt-6 flex flex-col gap-5" onSubmit={onSubmit} noValidate>
        <AuthField id="email" label={ts("seller.auth.email")} error={err?.at === "email" ? err.msg : null}>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            required
            ref={focusOnMount}
            {...described("email", err)}
            className={inputClass}
          />
        </AuthField>
        <Button type="submit" size="lg" full loading={busy}>
          {ts("seller.auth.sendResetLink")}
        </Button>
      </form>
      <p className="mt-6 border-t border-line pt-5 text-body-sm text-ink-2">
        {ts("seller.auth.rememberedIt")}{" "}
        <Link href={back} className={textLink}>
          {ts("seller.auth.backToSignIn")}
        </Link>
      </p>
    </div>
  );
}

export function ResetPasswordCard({
  token,
  linkError,
}: {
  token: string | null;
  linkError: boolean;
}) {
  const [err, setErr] = useState<Err>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  if (!token || linkError) {
    return (
      <Notice
        title={ts("seller.auth.linkExpiredTitle")}
        focus={false}
        actions={
          <Link href="/forgot-password" className={buttonClass({ size: "lg", full: true })}>
            {ts("seller.auth.sendNewLink")}
          </Link>
        }
      >
        {ts("seller.auth.linkExpiredBody")}
      </Notice>
    );
  }

  if (done) {
    return (
      <Notice
        tone="success"
        title={ts("seller.auth.passwordChanged")}
        actions={
          <Link href="/signin/email" className={buttonClass({ size: "lg", full: true })}>
            {ts("seller.auth.signIn")}
          </Link>
        }
      >
        {ts("seller.auth.passwordChangedBody")}
      </Notice>
    );
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const password = String(data.get("password") ?? "");
    if (password.length < MIN_PASSWORD_LENGTH) return setErr({ at: "password", msg: ts("seller.auth.errorPasswordShort") });
    if (password !== String(data.get("confirm") ?? ""))
      return setErr({ at: "confirm", msg: ts("seller.auth.passwordsDontMatchWeb") });
    setBusy(true);
    setErr(null);
    try {
      await resetPassword(token!, password);
      setDone(true);
    } catch (e2) {
      setErr({ at: "password", msg: errorMessage(e2) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-step">
      <h1 className="text-h1 font-semibold text-ink">{ts("seller.auth.newPasswordTitle")}</h1>
      <p className="mt-1 text-body-sm text-ink-2">
        {ts("seller.auth.newPasswordSubtitleWeb")}
      </p>
      <form className="mt-6 flex flex-col gap-5" onSubmit={onSubmit} noValidate>
        <AuthField
          id="password"
          label={ts("seller.auth.newPassword")}
          hint={ts("seller.auth.passwordHint")}
          error={err?.at === "password" ? err.msg : null}
        >
          <PasswordInput id="password" autoComplete="new-password" err={err} hint />
        </AuthField>
        <AuthField
          id="confirm"
          label={ts("seller.auth.typeItAgain")}
          error={err?.at === "confirm" ? err.msg : null}
        >
          <PasswordInput id="confirm" autoComplete="new-password" err={err} />
        </AuthField>
        <Button type="submit" size="lg" full loading={busy}>
          {ts("seller.auth.saveNewPassword")}
        </Button>
      </form>
    </div>
  );
}
