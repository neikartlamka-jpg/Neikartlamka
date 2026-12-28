"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { DeviceMobile, Info, Monitor } from "@phosphor-icons/react";
import type {
  AccountSettings,
  MyConsent,
  SignedInDevice,
  SignInMethods,
  StepUpPurpose,
  StepUpSent,
} from "@toumun/contracts";
import { Badge, Button, cn, Field, inputClass } from "@toumun/ui-web";
import { NotificationPreferencesGrid } from "@toumun/ui-web/notify-prefs";
import { formatDate, formatDateTime } from "@toumun/utils/date";
import { normalizeIndianMobile } from "@toumun/utils/phone";
import { ts } from "@toumun/i18n/seller";
import { linkGoogle } from "@/lib/auth-client";
import { clientApi, errorMessage } from "@/lib/client-api";
import { MIN_PASSWORD_LENGTH } from "@toumun/domain";

/*
 * Seller Hub → Account: sign-in and security, signed-in devices, notification choices, privacy and the
 * payout account (owners of a live shop). Sensitive changes ask for a step-up code first (phase1plan.md).
 */

const RESEND_AFTER = 30;
const card = "mt-3 rounded-sm border border-line bg-surface";
const textLink =
  "font-medium text-navy underline underline-offset-2 hover:no-underline disabled:opacity-50";
const prettyPhone = (p: string) => `+91 ${p.slice(3, 8)} ${p.slice(8)}`;
/** Moves focus to a field that appears after the person acts (stable identity, fires once). */
const focusOnMount = (el: HTMLElement | null) => el?.focus();

function Alert({ tone, children }: { tone: "danger" | "success" | "info"; children: ReactNode }) {
  return (
    <p
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "rounded-sm px-3 py-2.5 text-body-sm",
        tone === "danger" && "bg-danger-subtle text-danger",
        tone === "success" && "bg-success-subtle text-success",
        tone === "info" && "bg-info-subtle text-info",
      )}
    >
      {children}
    </p>
  );
}

function Loading() {
  return <div className={cn(card, "animate-pulse h-24 bg-sunken")} aria-hidden />;
}

/** Loads once on mount; `reload` fetches again. */
function useLoad<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadRef = useRef(load);
  const reload = useCallback(async () => {
    try {
      setData(await loadRef.current());
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, setData, error, reload };
}

/* Step-up code -------------------------------------------------------------------------- */

/**
 * "For your security, enter the code we sent to +91 ••••• 43210." Sends the code when it opens; `onConfirm`
 * runs the protected action with the code (its error shows here, so a wrong code can be retyped).
 */
export function StepUpPrompt({
  purpose,
  action,
  onConfirm,
  onCancel,
}: {
  purpose: StepUpPurpose;
  /** "change your payout account". */
  action: string;
  onConfirm: (code: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [sent, setSent] = useState<StepUpSent | null>(null);
  const [sentAt, setSentAt] = useState(0);
  const [now, setNow] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  const send = useCallback(async () => {
    setError(null);
    try {
      setSent(await clientApi.account.stepUpStart({ purpose }));
      const t = Date.now();
      setSentAt(t);
      setNow(t);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [purpose]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void send();
  }, [send]);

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

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("stepup") ?? "").replace(/\D/g, "");
    if (code.length !== 6) return setError(ts("seller.account.stepUp.enterSixDigits"));
    setBusy(true);
    setError(null);
    try {
      await onConfirm(code);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-4 rounded-sm border border-navy/30 bg-navy-subtle/40 p-4"
    >
      <div>
        <p className="text-body font-semibold text-ink">{ts("seller.account.stepUp.title")}</p>
        <p className="mt-1 text-body-sm text-ink-2">
          {sent ? (
            <>
              {sent.channel === "sms"
                ? ts("seller.account.stepUp.sentSms", { action })
                : ts("seller.account.stepUp.sentTo", { action })}{" "}
              <span className="font-medium whitespace-nowrap text-ink">{sent.to}</span>.
            </>
          ) : (
            <>{ts("seller.account.stepUp.sending", { action })}</>
          )}
        </p>
      </div>
      <Field id={`stepup-${purpose}`} label={ts("seller.account.stepUp.codeLabel")} error={error}>
        <input
          id={`stepup-${purpose}`}
          name="stepup"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={6}
          required
          ref={focusOnMount}
          aria-invalid={!!error || undefined}
          aria-describedby={error ? `stepup-${purpose}-error` : undefined}
          onInput={(e) => {
            const el = e.currentTarget;
            const digits = el.value.replace(/\D/g, "").slice(0, 6);
            if (digits !== el.value) el.value = digits;
          }}
          className={cn(inputClass, "max-w-48 text-center tracking-[0.4em] tabular-nums")}
        />
      </Field>
      {sent?.devCode ? (
        <p className="flex gap-2 rounded-sm bg-info-subtle p-3 text-caption text-info">
          <Info size={16} aria-hidden className="mt-px shrink-0" />
          <span>
            {ts("seller.account.stepUp.devCode")}{" "}
            <strong className="tabular-nums">{sent.devCode}</strong>.
          </span>
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={busy} disabled={!sent}>
          {ts("seller.common.confirm")}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
          {ts("seller.common.cancel")}
        </Button>
        <span className="text-body-sm text-ink-2" aria-live="polite">
          {sent && waitLeft > 0 ? (
            <span className="tabular-nums">
              {ts("seller.account.stepUp.resendIn", { seconds: String(waitLeft).padStart(2, "0") })}
            </span>
          ) : sent ? (
            <button type="button" className={textLink} onClick={() => void send()}>
              {ts("seller.account.stepUp.sendNew")}
            </button>
          ) : null}
        </span>
      </div>
    </form>
  );
}

/* Sign-in and security -------------------------------------------------------------------- */

function MethodRow({
  label,
  value,
  children,
}: {
  label: string;
  value: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
      <div className="min-w-0 flex-1">
        <p className="text-body-sm text-ink-3">{label}</p>
        <div className="text-body [overflow-wrap:anywhere] text-ink">{value}</div>
      </div>
      {children ? <div className="flex shrink-0 flex-wrap gap-2">{children}</div> : null}
    </div>
  );
}

type Panel = null | "password" | "phone";

export function SignInSecurity({ linkFailed = false }: { linkFailed?: boolean }) {
  const { data: m, setData, error } = useLoad(() => clientApi.account.signInMethods({}));
  const [panel, setPanel] = useState<Panel>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(
    linkFailed ? ts("seller.account.signIn.googleLinkFailed") : null,
  );
  const [busy, setBusy] = useState(false);

  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!m) return <Loading />;

  const done = (msg: string, next?: SignInMethods) => {
    if (next) setData(next);
    setPanel(null);
    setNotice(msg);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className={cn(card, "divide-y divide-line")}>
        <MethodRow
          label={ts("seller.account.mobileNumber")}
          value={
            m.phone ? (
              <span className="tabular-nums">{prettyPhone(m.phone)}</span>
            ) : (
              <span className="text-ink-3">{ts("seller.account.signIn.notAdded")}</span>
            )
          }
        >
          {m.phone ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setNotice(null);
                setPanel(panel === "phone" ? null : "phone");
              }}
              aria-expanded={panel === "phone"}
            >
              {ts("seller.common.change")}
            </Button>
          ) : null}
        </MethodRow>
        {panel === "phone" ? (
          <div className="px-4 py-4">
            <PhoneChange
              onDone={(next) => done(ts("seller.account.signIn.phoneChanged"), next)}
              onCancel={() => setPanel(null)}
            />
          </div>
        ) : null}
        <MethodRow
          label={ts("seller.account.email")}
          value={
            m.email ? (
              <span className="inline-flex flex-wrap items-center gap-2">
                {m.email}
                {m.emailVerified ? (
                  <Badge tone="success">{ts("seller.account.signIn.emailConfirmed")}</Badge>
                ) : (
                  <Badge tone="warning">{ts("seller.account.signIn.emailNotConfirmed")}</Badge>
                )}
              </span>
            ) : (
              <span className="text-ink-3">{ts("seller.account.signIn.notAdded")}</span>
            )
          }
        />
        <MethodRow
          label={ts("seller.account.signIn.password")}
          value={
            m.hasPassword ? (
              ts("seller.account.signIn.passwordSet")
            ) : m.canSetPassword ? (
              <span className="text-ink-3">{ts("seller.account.signIn.passwordNotSet")}</span>
            ) : (
              <span className="text-ink-3">{ts("seller.account.signIn.passwordNeedsEmail")}</span>
            )
          }
        >
          {m.canSetPassword ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setNotice(null);
                setPanel(panel === "password" ? null : "password");
              }}
              aria-expanded={panel === "password"}
            >
              {m.hasPassword ? ts("seller.common.change") : ts("seller.account.signIn.setPassword")}
            </Button>
          ) : null}
        </MethodRow>
        {panel === "password" ? (
          <div className="px-4 py-4">
            <PasswordForm
              hasPassword={m.hasPassword}
              onDone={async () => {
                done(
                  m.hasPassword
                    ? ts("seller.account.signIn.passwordChanged")
                    : ts("seller.account.signIn.passwordIsSet"),
                  await clientApi.account.signInMethods({}),
                );
              }}
              onCancel={() => setPanel(null)}
            />
          </div>
        ) : null}
        <MethodRow
          label="Google"
          value={
            m.google.linked ? (
              ts("seller.account.signIn.linked")
            ) : m.google.available ? (
              <span className="text-ink-3">{ts("seller.account.signIn.notLinked")}</span>
            ) : (
              <span className="text-ink-3">{ts("seller.account.signIn.googleOff")}</span>
            )
          }
        >
          {m.google.linked ? (
            <Button
              size="sm"
              variant="secondary"
              loading={busy}
              onClick={async () => {
                setBusy(true);
                setRowError(null);
                setNotice(null);
                try {
                  done(
                    ts("seller.account.signIn.googleRemoved"),
                    await clientApi.account.unlinkMethod({ provider: "google" }),
                  );
                } catch (e) {
                  setRowError(errorMessage(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {ts("seller.common.remove")}
            </Button>
          ) : m.google.available ? (
            <Button
              size="sm"
              variant="secondary"
              loading={busy}
              onClick={async () => {
                setBusy(true);
                setRowError(null);
                try {
                  await linkGoogle("/account");
                } catch (e) {
                  setRowError(errorMessage(e));
                  setBusy(false);
                }
              }}
            >
              {ts("seller.account.signIn.linkGoogle")}
            </Button>
          ) : null}
        </MethodRow>
        {m.apple.linked ? (
          <MethodRow label="Apple" value={ts("seller.account.signIn.appleLinked")} />
        ) : null}
      </div>
      {rowError ? <Alert tone="danger">{rowError}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}
    </div>
  );
}

function PasswordForm({
  hasPassword,
  onDone,
  onCancel,
}: {
  hasPassword: boolean;
  onDone: () => Promise<void>;
  onCancel: () => void;
}) {
  const [err, setErr] = useState<{ at: string; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);
  /** Setting a first password needs a step-up code; the form's values wait here meanwhile. */
  const [pending, setPending] = useState<{ newPassword: string; signOutOthers: boolean } | null>(
    null,
  );

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const currentPassword = String(data.get("current") ?? "");
    const newPassword = String(data.get("new") ?? "");
    const confirm = String(data.get("confirm") ?? "");
    const signOutOthers = Boolean(data.get("others"));
    if (hasPassword && !currentPassword)
      return setErr({ at: "current", msg: ts("seller.account.password.enterCurrent") });
    if (newPassword.length < MIN_PASSWORD_LENGTH)
      return setErr({ at: "new", msg: ts("seller.account.password.tooShort") });
    if (newPassword !== confirm)
      return setErr({ at: "confirm", msg: ts("seller.account.password.mismatch") });
    setErr(null);
    if (!hasPassword) return setPending({ newPassword, signOutOthers });
    setBusy(true);
    try {
      await clientApi.account.changePassword({ currentPassword, newPassword, signOutOthers });
      await onDone();
    } catch (e2) {
      const msg = errorMessage(e2);
      setErr({ at: /current/i.test(msg) ? "current" : "new", msg });
    } finally {
      setBusy(false);
    }
  }

  if (pending) {
    return (
      <StepUpPrompt
        purpose="password"
        action={ts("seller.account.stepUp.actionSetPassword")}
        onCancel={() => setPending(null)}
        onConfirm={async (stepUpCode) => {
          await clientApi.account.changePassword({ ...pending, stepUpCode });
          await onDone();
        }}
      />
    );
  }

  const fieldProps = (at: string) => ({
    "aria-invalid": err?.at === at || undefined,
    "aria-describedby": err?.at === at ? `pw-${at}-error` : undefined,
  });
  return (
    <form onSubmit={submit} noValidate className="max-w-md flex flex-col gap-4">
      {hasPassword ? (
        <Field
          id="pw-current"
          label={ts("seller.account.password.current")}
          error={err?.at === "current" ? err.msg : null}
        >
          <input
            id="pw-current"
            name="current"
            type="password"
            autoComplete="current-password"
            className={inputClass}
            {...fieldProps("current")}
          />
        </Field>
      ) : null}
      <Field
        id="pw-new"
        label={ts("seller.account.password.new")}
        hint={ts("seller.account.password.newHint")}
        error={err?.at === "new" ? err.msg : null}
      >
        <input
          id="pw-new"
          name="new"
          type="password"
          autoComplete="new-password"
          minLength={MIN_PASSWORD_LENGTH}
          maxLength={128}
          className={inputClass}
          {...fieldProps("new")}
        />
      </Field>
      <Field
        id="pw-confirm"
        label={ts("seller.account.password.again")}
        error={err?.at === "confirm" ? err.msg : null}
      >
        <input
          id="pw-confirm"
          name="confirm"
          type="password"
          autoComplete="new-password"
          className={inputClass}
          {...fieldProps("confirm")}
        />
      </Field>
      <label className="flex min-h-11 items-start gap-3 py-1 text-body-sm text-ink">
        <input
          type="checkbox"
          name="others"
          defaultChecked
          className="mt-0.5 size-5 shrink-0 accent-navy"
        />
        <span>{ts("seller.account.password.signOutOthers")}</span>
      </label>
      <div className="flex gap-3">
        <Button type="submit" loading={busy}>
          {hasPassword ? ts("seller.account.password.change") : ts("seller.common.continue")}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {ts("seller.common.cancel")}
        </Button>
      </div>
    </form>
  );
}

function PhoneChange({
  onDone,
  onCancel,
}: {
  onDone: (m: SignInMethods) => void;
  onCancel: () => void;
}) {
  type Step =
    | { kind: "stepup" }
    | { kind: "number"; stepUpCode: string }
    | { kind: "code"; stepUpCode: string; phone: string; devCode: string | null };
  const [step, setStep] = useState<Step>({ kind: "stepup" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (step.kind === "stepup")
    return (
      <StepUpPrompt
        purpose="phone"
        action={ts("seller.account.stepUp.actionChangePhone")}
        onCancel={onCancel}
        onConfirm={async (stepUpCode) => setStep({ kind: "number", stepUpCode })}
      />
    );

  if (step.kind === "number") {
    return (
      <form
        noValidate
        className="max-w-md flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const phone = normalizeIndianMobile(
            String(new FormData(e.currentTarget).get("newphone") ?? ""),
          );
          if (!phone) return setErr(ts("seller.account.phone.invalid"));
          setBusy(true);
          setErr(null);
          try {
            const r = await clientApi.account.phoneChangeStart({
              newPhone: phone,
              stepUpCode: step.stepUpCode,
            });
            setStep({ kind: "code", stepUpCode: step.stepUpCode, phone, devCode: r.devCode });
          } catch (e2) {
            const msg = errorMessage(e2);
            // A wrong or expired security code: start over with a new one.
            if (/security code/i.test(msg)) setStep({ kind: "stepup" });
            setErr(msg);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field
          id="newphone"
          label={ts("seller.account.phone.newLabel")}
          hint={ts("seller.account.phone.newHint")}
          error={err}
        >
          <div className="flex">
            <span className="inline-flex h-11 items-center rounded-l-sm border border-r-0 border-control bg-sunken px-3 text-body text-ink-2 tabular-nums">
              +91
            </span>
            <input
              id="newphone"
              name="newphone"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              maxLength={11}
              ref={focusOnMount}
              aria-invalid={!!err || undefined}
              aria-describedby={err ? "newphone-error" : "newphone-hint"}
              className={cn(inputClass, "rounded-l-none tabular-nums")}
            />
          </div>
        </Field>
        <div className="flex gap-3">
          <Button type="submit" loading={busy}>
            {ts("seller.account.phone.sendCode")}
          </Button>
          <Button type="button" variant="ghost" onClick={onCancel}>
            {ts("seller.common.cancel")}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form
      noValidate
      className="max-w-md flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const code = String(new FormData(e.currentTarget).get("newcode") ?? "").replace(/\D/g, "");
        if (code.length !== 6) return setErr(ts("seller.account.stepUp.enterSixDigits"));
        setBusy(true);
        setErr(null);
        try {
          onDone(
            await clientApi.account.phoneChangeConfirm({
              newPhone: step.phone,
              code,
              stepUpCode: step.stepUpCode,
            }),
          );
        } catch (e2) {
          setErr(errorMessage(e2));
        } finally {
          setBusy(false);
        }
      }}
    >
      <Field
        id="newcode"
        label={ts("seller.account.phone.codeSentTo", { phone: prettyPhone(step.phone) })}
        error={err}
        hint={ts("seller.account.phone.codeHint")}
      >
        <input
          id="newcode"
          name="newcode"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          ref={focusOnMount}
          aria-invalid={!!err || undefined}
          aria-describedby={err ? "newcode-error" : "newcode-hint"}
          className={cn(inputClass, "max-w-48 text-center tracking-[0.4em] tabular-nums")}
        />
      </Field>
      {step.devCode ? (
        <p className="flex gap-2 rounded-sm bg-info-subtle p-3 text-caption text-info">
          <Info size={16} aria-hidden className="mt-px shrink-0" />
          <span>
            {ts("seller.account.stepUp.devCodeNoSms")}{" "}
            <strong className="tabular-nums">{step.devCode}</strong>.
          </span>
        </p>
      ) : null}
      <div className="flex gap-3">
        <Button type="submit" loading={busy}>
          {ts("seller.account.phone.change")}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {ts("seller.common.cancel")}
        </Button>
      </div>
    </form>
  );
}

/* Signed-in devices ----------------------------------------------------------------------- */

const DEVICES_SHOWN = 5;

export function SignedInDevices() {
  const { data, error, reload } = useLoad(() => clientApi.account.devices({}));
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "danger" | "success"; text: string } | null>(null);
  const [showAll, setShowAll] = useState(false);

  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!data) return <Loading />;
  const others = data.filter((d) => !d.current);
  // This device first, then the most recent few; the rest behind "Show all".
  const ordered = [...data.filter((d) => d.current), ...others];
  const shown = showAll ? ordered : ordered.slice(0, DEVICES_SHOWN);

  async function run(key: string, fn: () => Promise<string>) {
    setBusy(key);
    setMsg(null);
    try {
      setMsg({ tone: "success", text: await fn() });
      await reload();
    } catch (e) {
      setMsg({ tone: "danger", text: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <ul className={cn(card, "divide-y divide-line")}>
        {shown.map((d: SignedInDevice) => (
          <li key={d.id} className="flex items-center gap-3 px-4 py-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-sunken text-ink-2">
              {d.kind === "app" ? (
                <DeviceMobile size={18} aria-hidden />
              ) : (
                <Monitor size={18} aria-hidden />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-body text-ink">
                {d.label}{" "}
                {d.current ? (
                  <Badge tone="success">{ts("seller.account.devices.thisDevice")}</Badge>
                ) : null}
              </p>
              <p className="text-caption text-ink-3">
                {ts("seller.account.devices.meta", {
                  signedIn: formatDate(d.signedInAt),
                  lastActive: formatDateTime(d.lastActiveAt),
                })}
              </p>
            </div>
            {d.current ? null : (
              <Button
                size="sm"
                variant="secondary"
                loading={busy === d.id}
                disabled={!!busy}
                onClick={() =>
                  run(d.id, async () => {
                    await clientApi.account.signOutDevice({ id: d.id });
                    return ts("seller.account.devices.signedOutOf", { device: d.label });
                  })
                }
              >
                {ts("seller.common.signOut")}
                <span className="sr-only">
                  {" "}
                  {ts("seller.account.devices.ofDevice", { device: d.label })}
                </span>
              </Button>
            )}
          </li>
        ))}
      </ul>
      {shown.length < ordered.length ? (
        <div>
          <Button variant="ghost" size="sm" onClick={() => setShowAll(true)}>
            {ts("seller.account.devices.showAll", { count: ordered.length })}
          </Button>
        </div>
      ) : null}
      {others.length > 1 ? (
        <div>
          <Button
            variant="secondary"
            loading={busy === "all"}
            disabled={!!busy}
            onClick={() =>
              run("all", async () => {
                const r = await clientApi.account.signOutOtherDevices({});
                return ts("seller.account.devices.signedOutOthers", { count: r.signedOut });
              })
            }
          >
            {ts("seller.account.devices.signOutAllOthers")}
          </Button>
        </div>
      ) : null}
      {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
      <p className="text-caption text-ink-3">{ts("seller.account.devices.note")}</p>
    </div>
  );
}

/* Notification choices -------------------------------------------------------------------- */

function Toggle({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="flex min-h-11 items-start gap-3 px-4 py-3">
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 size-5 shrink-0 accent-navy"
      />
      <span className="flex flex-col">
        <span className={cn("text-body text-ink", disabled && "text-ink-3")}>{label}</span>
        {hint ? <span className="text-caption text-ink-3">{hint}</span> : null}
      </span>
    </label>
  );
}

export function NotificationChoices() {
  const { data, setData, error } = useLoad(() => clientApi.account.settings({}));
  const [saveErr, setSaveErr] = useState<string | null>(null);
  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!data) return <Loading />;

  async function save(
    patch: Partial<
      Pick<AccountSettings, "emailOrderUpdates" | "whatsappOrderUpdates" | "marketingOptIn">
    >,
  ) {
    if (!data) return;
    setSaveErr(null);
    setData({ ...data, ...patch });
    try {
      setData(await clientApi.account.updateSettings(patch));
    } catch (e) {
      setData(data);
      setSaveErr(errorMessage(e));
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className={cn(card, "px-4 py-3")}>
        <NotificationPreferencesGrid
          load={() => clientApi.notifications.preferences({ audience: "seller" })}
          save={(input) => clientApi.notifications.setPreference({ audience: "seller", ...input })}
          reloadKey={`${data.email ?? ""}|${data.whatsappOrderUpdates}|${data.whatsappAvailable}`}
          hints={{
            push: ts("seller.account.notify.pushHint"),
            ...(data.whatsappAvailable
              ? { whatsapp: ts("seller.account.notify.whatsappHint") }
              : {}),
          }}
          describeError={(e) => errorMessage(e)}
        />
      </div>
      <div className={cn(card, "mt-0 divide-y divide-line")}>
        {data.whatsappAvailable ? (
          <Toggle
            id="n-whatsapp"
            label={ts("seller.account.notify.whatsapp")}
            hint={ts("seller.account.notify.whatsappSub")}
            checked={data.whatsappOrderUpdates}
            onChange={(v) => save({ whatsappOrderUpdates: v })}
          />
        ) : null}
        <Toggle
          id="n-marketing"
          label={ts("seller.account.notify.marketing")}
          hint={ts("seller.account.notify.marketingSub")}
          checked={data.marketingOptIn}
          onChange={(v) => save({ marketingOptIn: v })}
        />
      </div>
      {saveErr ? <Alert tone="danger">{saveErr}</Alert> : null}
    </div>
  );
}

/* Privacy ------------------------------------------------------------------------------------ */

export function PrivacySection() {
  const consents = useLoad(() => clientApi.account.consents({}));
  const settings = useLoad(() => clientApi.account.settings({}));
  const [msg, setMsg] = useState<{ tone: "danger" | "success"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<{ reason: string } | null>(null);

  async function download() {
    setBusy("export");
    setMsg(null);
    try {
      const r = await clientApi.account.exportData({});
      const url = URL.createObjectURL(new Blob([r.json], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = r.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMsg({ tone: "success", text: ts("seller.account.privacy.downloading") });
    } catch (e) {
      setMsg({ tone: "danger", text: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  }

  const deletion = settings.data?.deletionRequest;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h3 className="text-body font-semibold text-ink">
          {ts("seller.account.privacy.agreedHeading")}
        </h3>
        {consents.error ? (
          <Alert tone="danger">{consents.error}</Alert>
        ) : !consents.data ? (
          <Loading />
        ) : consents.data.length === 0 ? (
          <p className="mt-2 text-body-sm text-ink-3">{ts("seller.account.privacy.nothingYet")}</p>
        ) : (
          <ul className={cn(card, "divide-y divide-line")}>
            {consents.data.map((c: MyConsent) => (
              <li key={c.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="text-body text-ink">
                    {c.label}{" "}
                    {c.withdrawnAt ? (
                      <Badge tone="neutral">{ts("seller.account.privacy.withdrawn")}</Badge>
                    ) : null}
                  </p>
                  <p className="text-caption text-ink-3">
                    {[
                      c.withdrawnAt
                        ? ts("seller.account.privacy.withdrawnOn", {
                            date: formatDate(c.withdrawnAt),
                          })
                        : ts("seller.account.privacy.agreedOn", { date: formatDate(c.givenAt) }),
                      c.purpose.endsWith("terms") || c.purpose === "terms_privacy"
                        ? ts("seller.account.privacy.version", { version: c.noticeVersion })
                        : null,
                      c.channel === "app"
                        ? ts("seller.account.privacy.onApp")
                        : ts("seller.account.privacy.onWebsite"),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                {c.canWithdraw ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={busy === c.id}
                    disabled={!!busy}
                    onClick={async () => {
                      setBusy(c.id);
                      setMsg(null);
                      try {
                        consents.setData(await clientApi.account.withdrawConsent({ id: c.id }));
                        setMsg({
                          tone: "success",
                          text: ts("seller.account.privacy.withdrawnItem", { label: c.label }),
                        });
                      } catch (e) {
                        setMsg({ tone: "danger", text: errorMessage(e) });
                      } finally {
                        setBusy(null);
                      }
                    }}
                  >
                    {ts("seller.account.privacy.withdraw")}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-caption text-ink-3">{ts("seller.account.privacy.termsNote")}</p>
      </div>

      <div>
        <h3 className="text-body font-semibold text-ink">
          {ts("seller.account.privacy.download")}
        </h3>
        <p className="mt-1 text-body-sm text-ink-2">{ts("seller.account.privacy.downloadBody")}</p>
        <Button className="mt-3" variant="secondary" loading={busy === "export"} onClick={download}>
          {ts("seller.account.privacy.download")}
        </Button>
      </div>

      <div>
        <h3 className="text-body font-semibold text-ink">
          {ts("seller.account.privacy.deleteHeading")}
        </h3>
        {deletion ? (
          <p className="mt-1 text-body-sm text-ink-2">
            {ts("seller.account.privacy.deletionAskedBefore", {
              date: formatDate(deletion.createdAt),
            })}{" "}
            <span className="font-medium text-ink">{deletion.ticketNo}</span>
            {ts("seller.account.privacy.deletionAskedAfter")}
          </p>
        ) : deleting ? (
          <div className="max-w-xl mt-3 flex flex-col gap-4">
            <Field id="del-reason" label={ts("seller.account.privacy.deleteReason")}>
              <textarea
                id="del-reason"
                maxLength={500}
                rows={3}
                value={deleting.reason}
                onChange={(e) => setDeleting({ reason: e.target.value })}
                className={cn(inputClass, "h-auto py-2")}
              />
            </Field>
            <StepUpPrompt
              purpose="delete"
              action={ts("seller.account.stepUp.actionDelete")}
              onCancel={() => setDeleting(null)}
              onConfirm={async (stepUpCode) => {
                const r = await clientApi.account.requestDeletion({
                  reason: deleting.reason.trim() || undefined,
                  stepUpCode,
                });
                setDeleting(null);
                setMsg({
                  tone: "success",
                  text: ts("seller.account.privacy.deletionReceived", { ticket: r.ticketNo }),
                });
                await settings.reload();
              }}
            />
          </div>
        ) : (
          <>
            <p className="mt-1 text-body-sm text-ink-2">
              {ts("seller.account.privacy.deleteBody")}
            </p>
            <Button
              className="mt-3"
              variant="secondary"
              onClick={() => setDeleting({ reason: "" })}
            >
              {ts("seller.account.privacy.askDelete")}
            </Button>
          </>
        )}
      </div>
      {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
    </div>
  );
}

/* Payout account (owner of a live shop) --------------------------------------------------- */

export function PayoutChange() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<"bank" | "upi">("bank");
  const [pending, setPending] = useState<
    | { method: "bank"; holderName: string; accountNumber: string; ifsc: string }
    | { method: "upi"; holderName: string; upiId: string }
    | null
  >(null);
  const [err, setErr] = useState<{ at: string; msg: string } | null>(null);
  const [done, setDone] = useState(false);

  if (!open)
    return (
      <div className="mt-3 flex flex-col gap-3">
        <div>
          <Button
            variant="secondary"
            onClick={() => {
              setOpen(true);
              setDone(false);
            }}
          >
            {ts("seller.account.payout.change")}
          </Button>
        </div>
        {done ? <Alert tone="success">{ts("seller.account.payout.savedWeb")}</Alert> : null}
      </div>
    );

  if (pending)
    return (
      <div className="mt-3">
        <StepUpPrompt
          purpose="payout"
          action={ts("seller.account.stepUp.actionPayout")}
          onCancel={() => setPending(null)}
          onConfirm={async (stepUpCode) => {
            await clientApi.onboarding.savePayout({ ...pending, stepUpCode });
            setPending(null);
            setOpen(false);
            setDone(true);
            router.refresh();
          }}
        />
      </div>
    );

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const holderName = String(data.get("holder") ?? "").trim();
    if (holderName.length < 2)
      return setErr({ at: "holder", msg: ts("seller.account.payout.enterHolder") });
    if (method === "bank") {
      const accountNumber = String(data.get("account") ?? "").replace(/\s/g, "");
      const again = String(data.get("account2") ?? "").replace(/\s/g, "");
      const ifsc = String(data.get("ifsc") ?? "")
        .trim()
        .toUpperCase();
      if (!/^\d{9,18}$/.test(accountNumber))
        return setErr({ at: "account", msg: ts("seller.account.payout.accountDigits") });
      if (again !== accountNumber)
        return setErr({ at: "account2", msg: ts("seller.account.payout.accountMismatch") });
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc))
        return setErr({ at: "ifsc", msg: ts("seller.account.payout.ifscInvalid") });
      setErr(null);
      setPending({ method, holderName, accountNumber, ifsc });
    } else {
      const upiId = String(data.get("upi") ?? "")
        .trim()
        .toLowerCase();
      if (!/^[a-z0-9._-]{2,64}@[a-z]{2,32}$/.test(upiId))
        return setErr({ at: "upi", msg: ts("seller.account.payout.upiInvalid") });
      setErr(null);
      setPending({ method, holderName, upiId });
    }
  }

  const invalid = (at: string) => ({
    "aria-invalid": err?.at === at || undefined,
    "aria-describedby": err?.at === at ? `po-${at}-error` : undefined,
  });
  const errFor = (at: string) => (err?.at === at ? err.msg : null);

  return (
    <form onSubmit={submit} noValidate className={cn(card, "max-w-xl flex flex-col gap-4 p-4")}>
      <fieldset className="flex gap-4">
        <legend className="mb-2 text-body-sm font-medium text-ink">
          {ts("seller.account.payout.paidTo")}
        </legend>
        {(["bank", "upi"] as const).map((m) => (
          <label key={m} className="flex min-h-11 items-center gap-2 text-body text-ink">
            <input
              type="radio"
              name="method"
              value={m}
              checked={method === m}
              onChange={() => {
                setMethod(m);
                setErr(null);
              }}
              className="size-5 accent-navy"
            />
            {m === "bank" ? ts("seller.account.bankAccount") : ts("seller.account.upiId")}
          </label>
        ))}
      </fieldset>
      <Field id="po-holder" label={ts("seller.account.payout.holderName")} error={errFor("holder")}>
        <input
          id="po-holder"
          name="holder"
          autoComplete="name"
          className={inputClass}
          {...invalid("holder")}
        />
      </Field>
      {method === "bank" ? (
        <>
          <Field
            id="po-account"
            label={ts("seller.account.payout.accountNumber")}
            error={errFor("account")}
          >
            <input
              id="po-account"
              name="account"
              inputMode="numeric"
              autoComplete="off"
              className={cn(inputClass, "tabular-nums")}
              {...invalid("account")}
            />
          </Field>
          <Field
            id="po-account2"
            label={ts("seller.account.payout.accountNumberAgain")}
            error={errFor("account2")}
          >
            <input
              id="po-account2"
              name="account2"
              inputMode="numeric"
              autoComplete="off"
              className={cn(inputClass, "tabular-nums")}
              {...invalid("account2")}
            />
          </Field>
          <Field
            id="po-ifsc"
            label={ts("seller.account.ifsc")}
            hint={ts("seller.account.payout.ifscHint")}
            error={errFor("ifsc")}
          >
            <input
              id="po-ifsc"
              name="ifsc"
              autoComplete="off"
              className={cn(inputClass, "uppercase")}
              {...invalid("ifsc")}
            />
          </Field>
        </>
      ) : (
        <Field
          id="po-upi"
          label={ts("seller.account.upiId")}
          hint={ts("seller.account.payout.upiHint")}
          error={errFor("upi")}
        >
          <input
            id="po-upi"
            name="upi"
            autoComplete="off"
            autoCapitalize="none"
            className={inputClass}
            {...invalid("upi")}
          />
        </Field>
      )}
      <p className="text-caption text-ink-3">{ts("seller.account.payout.last4Note")}</p>
      <div className="flex gap-3">
        <Button type="submit">{ts("seller.common.continue")}</Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          {ts("seller.common.cancel")}
        </Button>
      </div>
    </form>
  );
}
