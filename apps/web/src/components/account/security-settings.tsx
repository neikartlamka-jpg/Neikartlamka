"use client";

import { useState, type FormEvent } from "react";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { AppleLogo, DesktopTower, DeviceMobile, DownloadSimple, Info } from "@phosphor-icons/react";
import type { MyConsent, SignedInDevice, SignInMethods } from "@toumun/contracts";
import { Badge, Button, cn, Field, Input, inputClass } from "@toumun/ui-web";
import { formatPhone, normalizeIndianMobile } from "@toumun/utils/phone";
import { linkGoogle } from "@/lib/auth-client";
import { clientApi, errorMessage } from "@/lib/client-api";
import { GoogleMark } from "./auth-ui";
import { StepUp } from "./step-up";
import { richText } from "@/lib/rich-text";

import { useT } from "@toumun/i18n/react";
import { MIN_PASSWORD_LENGTH } from "@toumun/domain";

const PANEL = "rounded-md bg-surface shadow-e1 ring-1 ring-line/70 p-4 sm:p-5";
const ROW = "flex min-h-14 flex-wrap items-center justify-between gap-3 py-2";
const dateFmt = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Kolkata",
});
const when = (iso: string) => dateFmt.format(new Date(iso));

function Status({ text, tone }: { text: string | null; tone: "ok" | "error" }) {
  return text ? (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={cn("mt-2 text-body-sm", tone === "error" ? "text-danger" : "text-success")}
    >
      {text}
    </p>
  ) : null;
}

// Sign-in and security --------------------------------------------------------------

export function SignInSecurity({
  initial,
  linkError = false,
}: {
  initial: SignInMethods;
  linkError?: boolean;
}) {
  const router = useRouter();
  const t = useT();
  const [m, setM] = useState(initial);
  const [error, setError] = useState<string | null>(
    linkError ? t("web.account.security.googleLinkError") : null,
  );
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<"password" | "phone" | null>(null);

  const say = (ok: string | null, err: string | null = null) => {
    setDone(ok);
    setError(err);
  };

  async function unlink(provider: "google" | "apple") {
    setBusy(provider);
    try {
      setM(await clientApi.account.unlinkMethod({ provider }));
      say(
        provider === "google"
          ? t("web.account.security.googleRemoved")
          : t("web.account.security.appleRemoved"),
      );
    } catch (err) {
      say(null, errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="security" className={PANEL}>
      <h2 id="security" className="text-h3 font-semibold text-ink">
        {t("web.account.security.title")}
      </h2>
      <p className="mt-1 text-body-sm text-ink-2">{t("web.account.security.intro")}</p>
      <ul className="mt-2 divide-y divide-line">
        <li className={ROW}>
          <span>
            <span className="block text-body-sm font-medium text-ink">
              {t("web.account.security.mobile")}
            </span>
            <span className="block text-caption text-ink-3 tabular-nums">
              {m.phone
                ? t("web.account.security.mobileSms", { phone: formatPhone(m.phone) })
                : t("web.account.security.notAdded")}
            </span>
          </span>
          {m.phone ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setOpen(open === "phone" ? null : "phone")}
              aria-expanded={open === "phone"}
            >
              {t("web.account.security.change")}
            </Button>
          ) : null}
        </li>
        {open === "phone" ? (
          <li className="pb-3">
            <ChangePhone
              onDone={(next) => {
                setM(next);
                setOpen(null);
                say(t("web.account.security.phoneChanged"));
                router.refresh();
              }}
              onCancel={() => setOpen(null)}
            />
          </li>
        ) : null}

        <li className={ROW}>
          <span>
            <span className="block text-body-sm font-medium text-ink">
              {t("web.account.security.emailPassword")}
            </span>
            <span className="block text-caption text-ink-3">
              {m.hasPassword
                ? t("web.account.security.passwordSet", {
                    email: m.email ?? t("web.account.security.yourEmail"),
                  })
                : m.canSetPassword
                  ? t("web.account.security.noPassword")
                  : t("web.account.security.addEmailFirst")}
            </span>
          </span>
          {m.canSetPassword ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setOpen(open === "password" ? null : "password")}
              aria-expanded={open === "password"}
            >
              {m.hasPassword
                ? t("web.account.security.changePassword")
                : t("web.account.security.setPasswordButton")}
            </Button>
          ) : null}
        </li>
        {open === "password" ? (
          <li className="pb-3">
            <PasswordForm
              hasPassword={m.hasPassword}
              onDone={(msg) => {
                setM({ ...m, hasPassword: true });
                setOpen(null);
                say(msg);
              }}
              onCancel={() => setOpen(null)}
            />
          </li>
        ) : null}

        <li className={ROW}>
          <span className="flex items-center gap-3">
            <GoogleMark />
            <span>
              <span className="block text-body-sm font-medium text-ink">Google</span>
              <span className="block text-caption text-ink-3">
                {m.google.linked
                  ? t("web.account.security.googleConnected")
                  : m.google.available
                    ? t("web.account.security.notConnected")
                    : t("web.account.security.googleOff")}
              </span>
            </span>
          </span>
          {m.google.linked ? (
            <Button
              variant="ghost"
              size="sm"
              loading={busy === "google"}
              onClick={() => unlink("google")}
            >
              {t("cart.remove")}
            </Button>
          ) : m.google.available ? (
            <Button
              variant="secondary"
              size="sm"
              loading={busy === "google-link"}
              onClick={async () => {
                setBusy("google-link");
                try {
                  await linkGoogle("/account/settings");
                } catch (err) {
                  say(null, errorMessage(err));
                  setBusy(null);
                }
              }}
            >
              {t("web.account.security.connect")}
            </Button>
          ) : null}
        </li>

        <li className={ROW}>
          <span className="flex items-center gap-3">
            <AppleLogo size={20} weight="fill" aria-hidden />
            <span>
              <span className="block text-body-sm font-medium text-ink">Apple</span>
              <span className="block text-caption text-ink-3">
                {m.apple.linked
                  ? t("web.account.security.appleConnected")
                  : t("web.account.security.appleAvailable")}
              </span>
            </span>
          </span>
          {m.apple.linked ? (
            <Button
              variant="ghost"
              size="sm"
              loading={busy === "apple"}
              onClick={() => unlink("apple")}
            >
              {t("cart.remove")}
            </Button>
          ) : null}
        </li>
      </ul>
      <Status text={error} tone="error" />
      <Status text={done} tone="ok" />
    </section>
  );
}

function PasswordForm({
  hasPassword,
  onDone,
  onCancel,
}: {
  hasPassword: boolean;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [signOutOthers, setSignOutOthers] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const others = (
    <label className="flex min-h-11 items-start gap-3 py-1 text-body-sm text-ink">
      <input
        type="checkbox"
        checked={signOutOthers}
        onChange={(e) => setSignOutOthers(e.target.checked)}
        className="mt-0.5 size-5 shrink-0 accent-navy"
      />
      <span>{t("web.account.security.signOutOthers")}</span>
    </label>
  );
  const newField = (
    <Field
      id="new-password"
      label={t("web.account.security.newPassword")}
      hint={t("web.account.security.newPasswordHint")}
    >
      <Input
        id="new-password"
        type="password"
        autoComplete="new-password"
        value={next}
        onChange={(e) => setNext(e.target.value)}
        minLength={MIN_PASSWORD_LENGTH}
        maxLength={128}
        required
      />
    </Field>
  );

  if (!hasPassword) {
    return (
      <div className="flex flex-col gap-3">
        {newField}
        {others}
        {confirming ? (
          <StepUp
            purpose="password"
            confirmLabel={t("web.account.security.setPassword")}
            onCancel={onCancel}
            onConfirm={async (code) => {
              await clientApi.account.changePassword({
                newPassword: next,
                signOutOthers,
                stepUpCode: code,
              });
              onDone(t("web.account.security.passwordSetDone"));
            }}
          />
        ) : (
          <>
            {error ? (
              <p role="alert" className="text-body-sm text-danger">
                {error}
              </p>
            ) : null}
            <div className="flex gap-2">
              <Button
                onClick={() => {
                  if (next.length < MIN_PASSWORD_LENGTH) return setError(t("web.account.security.minLength"));
                  setError(null);
                  setConfirming(true);
                }}
              >
                {t("web.account.continue")}
              </Button>
              <Button variant="ghost" onClick={onCancel}>
                {t("common.cancel")}
              </Button>
            </div>
          </>
        )}
      </div>
    );
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (next.length < MIN_PASSWORD_LENGTH) return setError(t("web.account.security.minLengthNew"));
    setBusy(true);
    setError(null);
    try {
      await clientApi.account.changePassword({
        currentPassword: current,
        newPassword: next,
        signOutOthers,
      });
      onDone(
        signOutOthers
          ? t("web.account.security.passwordChangedOthers")
          : t("web.account.security.passwordChanged"),
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
      <Field id="current-password" label={t("web.account.security.currentPassword")}>
        <Input
          id="current-password"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          required
        />
      </Field>
      {newField}
      {others}
      {error ? (
        <p role="alert" className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" loading={busy}>
          {t("web.account.security.changePassword")}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}

function ChangePhone({
  onDone,
  onCancel,
}: {
  onDone: (m: SignInMethods) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [raw, setRaw] = useState("");
  const [stage, setStage] = useState<{
    newPhone: string;
    stepUpCode: string;
    devCode: string | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!stage) {
    return (
      <StepUp
        purpose="phone"
        intro={t("web.account.security.phoneStepUp")}
        confirmLabel={t("web.account.security.sendNewCode")}
        onCancel={onCancel}
        onConfirm={async (code) => {
          const newPhone = normalizeIndianMobile(raw);
          if (!newPhone) throw new Error(t("web.account.security.phoneInvalid"));
          const r = await clientApi.account.phoneChangeStart({ newPhone, stepUpCode: code });
          setStage({ newPhone, stepUpCode: code, devCode: r.devCode });
        }}
      >
        <Field id="new-phone" label={t("web.account.security.newMobile")}>
          <div className="flex">
            <span className="inline-flex h-11 items-center rounded-l-sm border border-r-0 border-control bg-sunken px-3 text-body text-ink-2">
              +91
            </span>
            <input
              id="new-phone"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              maxLength={11}
              value={raw}
              onChange={(e) => setRaw(e.target.value)}
              className={cn(inputClass, "rounded-l-none tabular-nums")}
            />
          </div>
        </Field>
      </StepUp>
    );
  }

  return (
    <form
      className="mt-3 flex flex-col gap-3 rounded-sm bg-canvas p-3 ring-1 ring-line sm:p-4"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        const code = String(new FormData(e.currentTarget).get("code") ?? "").replace(/\D/g, "");
        if (code.length !== 6) return setError(t("web.account.security.codeIncomplete"));
        setBusy(true);
        setError(null);
        try {
          onDone(
            await clientApi.account.phoneChangeConfirm({
              newPhone: stage.newPhone,
              code,
              stepUpCode: stage.stepUpCode,
            }),
          );
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="text-body-sm text-ink-2">
        {richText(t("web.account.security.codeSent"), {
          phone: (
            <span className="font-medium text-ink tabular-nums">{formatPhone(stage.newPhone)}</span>
          ),
        })}
      </p>
      <Field id="new-phone-code" label={t("web.account.security.newCode")} error={error}>
        <input
          id="new-phone-code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          aria-invalid={!!error || undefined}
          className={cn(inputClass, "max-w-48 text-center tracking-[0.4em] tabular-nums")}
        />
      </Field>
      {stage.devCode ? (
        <p className="flex gap-2 rounded-sm bg-info-subtle p-3 text-caption text-info">
          <Info size={16} aria-hidden className="mt-px shrink-0" />
          <span>
            {richText(t("web.account.security.devCode"), {
              code: <strong className="tabular-nums">{stage.devCode}</strong>,
            })}
          </span>
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" loading={busy}>
          {t("web.account.security.changeNumber")}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}

// Signed-in devices ----------------------------------------------------------------

const DEVICES_SHOWN = 5;

export function SignedInDevices({ initial }: { initial: SignedInDevice[] }) {
  const t = useT();
  const [list, setList] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const others = list.filter((d) => !d.current);
  // This device first; a long history folds after a few rows.
  const ordered = [...list.filter((d) => d.current), ...others];
  const shown = showAll ? ordered : ordered.slice(0, DEVICES_SHOWN);

  return (
    <section aria-labelledby="devices" className={PANEL}>
      <h2 id="devices" className="text-h3 font-semibold text-ink">
        {t("web.account.devices.title")}
      </h2>
      <p className="mt-1 text-body-sm text-ink-2">{t("web.account.devices.intro")}</p>
      <ul className="mt-2 divide-y divide-line">
        {shown.map((d) => (
          <li key={d.id} className={ROW}>
            <span className="flex items-center gap-3">
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-navy-subtle text-navy">
                {d.kind === "app" ? (
                  <DeviceMobile size={20} aria-hidden />
                ) : (
                  <DesktopTower size={20} aria-hidden />
                )}
              </span>
              <span>
                <span className="flex items-center gap-2 text-body-sm font-medium text-ink">
                  {d.label}
                  {d.current ? (
                    <Badge tone="success">{t("web.account.devices.thisDevice")}</Badge>
                  ) : null}
                </span>
                <span className="block text-caption text-ink-3">
                  {t("web.account.devices.times", {
                    signedIn: when(d.signedInAt),
                    lastActive: when(d.lastActiveAt),
                  })}
                </span>
              </span>
            </span>
            {d.current ? null : (
              <Button
                variant="ghost"
                size="sm"
                loading={busy === d.id}
                onClick={async () => {
                  setBusy(d.id);
                  setError(null);
                  setDone(null);
                  try {
                    await clientApi.account.signOutDevice({ id: d.id });
                    setList((l) => l.filter((x) => x.id !== d.id));
                    setDone(t("web.account.devices.signedOut", { device: d.label }));
                  } catch (err) {
                    setError(errorMessage(err));
                  } finally {
                    setBusy(null);
                  }
                }}
              >
                {t("account.signOut")}
                <span className="sr-only"> {d.label}</span>
              </Button>
            )}
          </li>
        ))}
      </ul>
      {shown.length < ordered.length ? (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="mt-1 inline-flex min-h-10 items-center text-body-sm font-medium text-navy underline underline-offset-2 hover:no-underline"
        >
          {t("web.account.devices.showAll", { count: ordered.length })}
        </button>
      ) : null}
      {others.length > 1 ? (
        <Button
          variant="secondary"
          className="mt-3 flex"
          loading={busy === "all"}
          onClick={async () => {
            setBusy("all");
            setError(null);
            setDone(null);
            try {
              const r = await clientApi.account.signOutOtherDevices({});
              setList((l) => l.filter((x) => x.current));
              setDone(t("web.account.devices.signedOutOthers", { count: r.signedOut }));
            } catch (err) {
              setError(errorMessage(err));
            } finally {
              setBusy(null);
            }
          }}
        >
          {t("web.account.devices.signOutAll")}
        </Button>
      ) : null}
      <Status text={error} tone="error" />
      <Status text={done} tone="ok" />
    </section>
  );
}

// Privacy ------------------------------------------------------------------------------

export function PrivacySettings({ initial }: { initial: MyConsent[] }) {
  const t = useT();
  const [list, setList] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function download() {
    setBusy("export");
    setError(null);
    setDone(null);
    try {
      const r = await clientApi.account.exportData({});
      const url = URL.createObjectURL(new Blob([r.json], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = r.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setDone(t("web.account.privacy.downloaded"));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="privacy" className={PANEL}>
      <h2 id="privacy" className="text-h3 font-semibold text-ink">
        {t("web.account.privacy.title")}
      </h2>
      <p className="mt-1 text-body-sm text-ink-2">
        {richText(t("web.account.privacy.intro"), {
          link: (
            <Link href="/legal/privacy" className="font-medium text-navy underline">
              {t("web.account.privacy.notice")}
            </Link>
          ),
        })}
      </p>
      {list.length ? (
        <ul className="mt-2 divide-y divide-line">
          {list.map((c) => (
            <li key={c.id} className={ROW}>
              <span>
                <span className="block text-body-sm font-medium text-ink">{consentTitle(t, c)}</span>
                <span className="block text-caption text-ink-3">
                  {c.withdrawnAt
                    ? t("web.account.privacy.withdrawnLine", {
                        given: when(c.givenAt),
                        withdrawn: when(c.withdrawnAt),
                      })
                    : c.purpose === "terms_privacy"
                      ? t(
                          c.channel === "app"
                            ? "web.account.privacy.agreedVersionApp"
                            : "web.account.privacy.agreedVersionWebsite",
                          { given: when(c.givenAt), version: String(c.noticeVersion) },
                        )
                      : t(
                          c.channel === "app"
                            ? "web.account.privacy.agreedApp"
                            : "web.account.privacy.agreedWebsite",
                          { given: when(c.givenAt) },
                        )}
                </span>
              </span>
              {c.canWithdraw ? (
                <Button
                  variant="ghost"
                  size="sm"
                  loading={busy === c.id}
                  onClick={async () => {
                    setBusy(c.id);
                    setError(null);
                    setDone(null);
                    try {
                      setList(await clientApi.account.withdrawConsent({ id: c.id }));
                      setDone(t("web.account.privacy.withdrawn"));
                    } catch (err) {
                      setError(errorMessage(err));
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  {t("web.account.privacy.withdraw")}
                  <span className="sr-only"> {c.label}</span>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-2 text-caption text-ink-3">{t("web.account.privacy.cantWithdraw")}</p>
      <Button variant="secondary" className="mt-3" loading={busy === "export"} onClick={download}>
        <DownloadSimple size={18} aria-hidden /> {t("web.account.privacy.download")}
      </Button>
      <Status text={error} tone="error" />
      <Status text={done} tone="ok" />
    </section>
  );
}

const CONSENT_PURPOSES = [
  "terms_privacy",
  "marketing",
  "seller_terms",
  "rider_terms",
  "order_updates_email_optout",
  "order_updates_whatsapp",
] as const;

/** The consent's title in the visitor's language; the server's English label for a purpose we don't know yet. */
function consentTitle(t: ReturnType<typeof useT>, c: { purpose: string; label: string }): string {
  return (CONSENT_PURPOSES as readonly string[]).includes(c.purpose)
    ? t(`web.consent.purpose.${c.purpose as (typeof CONSENT_PURPOSES)[number]}`)
    : c.label;
}
