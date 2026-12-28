"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Warning } from "@phosphor-icons/react";
import type { AccountSettings } from "@toumun/contracts";
import { Badge, Button, cn, Field, Input } from "@toumun/ui-web";
import { NotificationPreferencesGrid, type NotifyPrefsCopy } from "@toumun/ui-web/notify-prefs";
import { PasskeyList, type PasskeyListCopy } from "@toumun/ui-web/passkey";
import type { MessageKey } from "@toumun/i18n";
import { API_URL, clientApi, errorMessage } from "@/lib/client-api";
import { StepUp } from "./step-up";
import { richText } from "@/lib/rich-text";

import { useT } from "@toumun/i18n/react";

const PANEL = "rounded-md bg-surface shadow-e1 ring-1 ring-line/70";

type T = ReturnType<typeof useT>;

/** The server sends topic names in English; the shop site shows its own words for the customer topics. */
const TOPIC_WORDS: Record<string, [MessageKey, MessageKey]> = {
  order_updates: ["web.notifyPrefs.topic.order_updates", "web.notifyPrefs.topic.order_updatesNote"],
  delivery: ["web.notifyPrefs.topic.delivery", "web.notifyPrefs.topic.deliveryNote"],
  payments: ["web.notifyPrefs.topic.payments", "web.notifyPrefs.topic.paymentsNote"],
  alerts: ["web.notifyPrefs.topic.alerts", "web.notifyPrefs.topic.alertsNote"],
};

function notifyCopy(t: T): NotifyPrefsCopy {
  const channel = {
    push: t("web.notifyPrefs.push"),
    whatsapp: t("web.notifyPrefs.whatsapp"),
    email: t("web.notifyPrefs.email"),
    sms: t("web.notifyPrefs.sms"),
  };
  return {
    intro: t("web.notifyPrefs.intro"),
    locked: t("web.notifyPrefs.locked"),
    tryAgain: t("web.notifyPrefs.tryAgain"),
    saveError: t("web.notifyPrefs.saveError"),
    channel,
    channelShort: { ...channel, push: t("web.notifyPrefs.pushShort") },
    defaultHint: {
      push: t("web.notifyPrefs.pushHint"),
      whatsapp: t("web.account.settings.whatsappOff"),
      email: t("web.account.settings.emailPrefHint"),
      sms: t("web.notifyPrefs.smsHint"),
    },
    switchLabel: (ch, topic) => t("web.notifyPrefs.switchLabel", { channel: ch, topic }),
    topic: (topic) => {
      const keys = TOPIC_WORDS[topic];
      return keys ? { label: t(keys[0]), description: t(keys[1]) } : undefined;
    },
  };
}

function passkeyCopy(t: T): PasskeyListCopy {
  return {
    title: t("web.passkeys.title"),
    intro: t("web.passkeys.intro"),
    none: t("web.passkeys.none"),
    add: t("web.passkeys.add"),
    remove: t("web.passkeys.remove"),
    fallbackName: t("web.passkeys.fallbackName"),
    removeLabel: (name) => t("web.passkeys.removeLabel", { name }).trim(),
    confirmRemove: t("web.passkeys.confirmRemove"),
    addFailed: t("web.passkeys.addFailed"),
    added: (d) =>
      t("web.passkeys.added", {
        date: d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }),
      }),
  };
}

export function SettingsForm({
  initial,
  security,
}: {
  initial: AccountSettings;
  /** Sign-in methods, devices and privacy (security-settings.tsx), placed between notifications and deletion. */
  security?: ReactNode;
}) {
  const router = useRouter();
  const t = useT();
  const [s, setS] = useState(initial);
  const [name, setName] = useState(initial.name);
  const [email, setEmail] = useState(initial.email ?? "");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Replacing an email that's already on the account needs a step-up code.
  const [confirmEmail, setConfirmEmail] = useState(false);

  async function update(
    patch: Parameters<typeof clientApi.account.updateSettings>[0],
    message: string,
  ) {
    setError(null);
    setSaved(null);
    try {
      const next = await clientApi.account.updateSettings(patch);
      setS(next);
      setSaved(message);
      router.refresh();
      return next;
    } catch (e) {
      setError(errorMessage(e));
      return null;
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <section aria-labelledby="profile" className={cn(PANEL, "p-4 sm:p-5")}>
        <h2 id="profile" className="text-h3 font-semibold text-ink">
          {t("web.account.settings.details")}
        </h2>
        <form
          className="mt-3 grid gap-3 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const nextEmail = email.trim();
            if (s.email && nextEmail.toLowerCase() !== s.email.toLowerCase()) {
              setConfirmEmail(true);
              return;
            }
            setSaving(true);
            const next = await update(
              { name, email: nextEmail },
              t("web.account.settings.detailsSaved"),
            );
            if (next) {
              setName(next.name);
              setEmail(next.email ?? "");
            }
            setSaving(false);
          }}
        >
          <Field id="name" label={t("web.account.settings.name")}>
            <Input
              id="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              minLength={2}
              maxLength={60}
              required
              autoComplete="name"
            />
          </Field>
          <Field
            id="email"
            label={t("web.account.settings.email")}
            hint={t("web.account.settings.emailHint")}
          >
            <Input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              maxLength={120}
              autoComplete="email"
            />
          </Field>
          <Field
            id="phone"
            label={t("web.account.settings.phone")}
            hint={t("web.account.settings.phoneHint")}
          >
            <Input id="phone" value={s.phone ?? ""} readOnly disabled />
          </Field>
          <div className="flex items-end">
            <Button type="submit" loading={saving}>
              {t("web.account.settings.saveDetails")}
            </Button>
          </div>
        </form>
        {confirmEmail ? (
          <StepUp
            purpose="email"
            intro={
              email.trim()
                ? t("web.account.settings.replaceEmail")
                : t("web.account.settings.removeEmail")
            }
            confirmLabel={t("web.account.settings.saveDetails")}
            onCancel={() => {
              setConfirmEmail(false);
              setEmail(s.email ?? "");
            }}
            onConfirm={async (code) => {
              const next = await clientApi.account.updateSettings({
                name,
                email: email.trim(),
                stepUpCode: code,
              });
              setS(next);
              setName(next.name);
              setEmail(next.email ?? "");
              setConfirmEmail(false);
              setError(null);
              setSaved(t("web.account.settings.detailsSaved"));
              router.refresh();
            }}
          />
        ) : null}
      </section>

      <section aria-labelledby="alerts" className={cn(PANEL, "p-4 sm:p-5")}>
        <h2 id="alerts" className="text-h3 font-semibold text-ink">
          {t("account.notifications")}
        </h2>
        <NotificationPreferencesGrid
          className="mt-3"
          load={() => clientApi.notifications.preferences({ audience: "customer" })}
          save={(input) =>
            clientApi.notifications.setPreference({ audience: "customer", ...input })
          }
          reloadKey={`${s.email ?? ""}|${s.whatsappOrderUpdates}|${s.whatsappAvailable}`}
          hints={{
            email: t("web.account.settings.emailPrefHint"),
            whatsapp: s.whatsappAvailable
              ? t("web.account.settings.whatsappPrefHint")
              : t("web.account.settings.whatsappOff"),
          }}
          describeError={(e) => errorMessage(e)}
          copy={notifyCopy(t)}
        />
        <h3 className="mt-5 text-body font-semibold text-ink">
          {t("web.account.settings.whatsappOffers")}
        </h3>
        <ul className="mt-1 divide-y divide-line">
          {s.whatsappAvailable ? (
            <Toggle
              label={t("web.account.settings.whatsappUpdates")}
              note={
                s.phone
                  ? t("web.account.settings.whatsappTo", { phone: s.phone })
                  : t("web.account.settings.needsPhone")
              }
              checked={s.whatsappOrderUpdates}
              disabled={!s.phone}
              onChange={(v) =>
                update(
                  { whatsappOrderUpdates: v },
                  v
                    ? t("web.account.settings.whatsappOn")
                    : t("web.account.settings.whatsappOffSaved"),
                )
              }
            />
          ) : (
            <li className="flex min-h-14 items-center justify-between gap-3 py-2">
              <span>
                <span className="block text-body-sm font-medium text-ink">
                  {t("web.account.settings.whatsappUpdates")}
                </span>
                <span className="block text-caption text-ink-3">
                  {t("web.account.settings.whatsappSoon")}
                </span>
              </span>
              <Badge className="shrink-0 whitespace-nowrap">{t("web.account.settings.comingSoon")}</Badge>
            </li>
          )}
          <Toggle
            label={t("web.account.settings.offers")}
            note={t("web.account.settings.offersNote")}
            checked={s.marketingOptIn}
            onChange={(v) =>
              update(
                { marketingOptIn: v },
                v ? t("web.account.settings.offersOn") : t("web.account.settings.offersOff"),
              )
            }
          />
        </ul>
      </section>

      <p aria-live="polite" className={cn("text-body-sm", error ? "text-danger" : "text-success")}>
        {error ?? saved ?? ""}
      </p>

      {security}

      {/* Hidden in browsers without passkey support. */}
      <PasskeyList apiUrl={API_URL} className={cn(PANEL, "p-4 sm:p-5")} copy={passkeyCopy(t)} />

      <DeleteAccount
        request={s.deletionRequest}
        onRequested={(ticketNo) =>
          setS({
            ...s,
            deletionRequest: { ticketNo, status: "open", createdAt: new Date().toISOString() },
          })
        }
      />
    </div>
  );
}

function Toggle({
  label,
  note,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  note: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <li className="flex min-h-14 items-center justify-between gap-3 py-2">
      <span>
        <span className="block text-body-sm font-medium text-ink">{label}</span>
        <span className="block text-caption text-ink-3">{note}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled || busy}
        onClick={async () => {
          setBusy(true);
          await onChange(!checked);
          setBusy(false);
        }}
        className={cn(
          "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:opacity-50",
          checked ? "bg-navy" : "bg-control",
        )}
      >
        <span
          className={cn(
            "inline-block size-5 rounded-full bg-white shadow-e1 transition-transform",
            checked ? "translate-x-6" : "translate-x-1",
          )}
        />
      </button>
    </li>
  );
}

function DeleteAccount({
  request,
  onRequested,
}: {
  request: AccountSettings["deletionRequest"];
  onRequested: (ticketNo: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  return (
    <section aria-labelledby="delete" className={cn(PANEL, "p-4 sm:p-5")}>
      <h2 id="delete" className="text-h3 font-semibold text-ink">
        {t("web.account.delete.title")}
      </h2>
      <div className="mt-2 flex flex-col gap-2 text-body-sm text-ink-2">
        <p>{t("web.account.delete.lead")}</p>
        <ul className="list-disc pl-5">
          <li>{t("web.account.delete.point1")}</li>
          <li>{t("web.account.delete.point2")}</li>
          <li>{t("web.account.delete.point3")}</li>
          <li>{t("web.account.delete.point4")}</li>
          <li>{t("web.account.delete.point5")}</li>
        </ul>
      </div>
      {request ? (
        <p className="mt-3 rounded-sm bg-navy-subtle px-3 py-2 text-body-sm text-ink">
          {richText(
            t(
              request.status === "open"
                ? "web.account.delete.requestOpen"
                : "web.account.delete.requestHandled",
            ),
            {
              ticketNo: <span className="font-semibold tabular-nums">{request.ticketNo}</span>,
              link: (
                <a href="/account/support" className="font-medium text-navy underline">
                  {t("account.support")}
                </a>
              ),
            },
          )}
        </p>
      ) : open ? (
        <form
          className="mt-3 flex flex-col gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            setConfirming(true);
          }}
        >
          <label className="flex flex-col gap-1.5">
            <span className="text-body-sm font-medium text-ink">{t("web.account.delete.why")}</span>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
              rows={3}
              className="rounded-sm border border-control bg-surface px-3 py-2 text-body text-ink hover:border-ink"
            />
          </label>
          <p className="flex items-start gap-2 text-body-sm text-danger">
            <Warning size={18} aria-hidden className="mt-px shrink-0" />{" "}
            {t("web.account.delete.warning")}
          </p>
          {confirming ? (
            <StepUp
              purpose="delete"
              confirmVariant="danger"
              confirmLabel={t("web.account.delete.send")}
              onCancel={() => setConfirming(false)}
              onConfirm={async (code) => {
                const r = await clientApi.account.requestDeletion({
                  reason: reason.trim() || undefined,
                  stepUpCode: code,
                });
                onRequested(r.ticketNo);
              }}
            />
          ) : (
            <div className="flex gap-2">
              <Button type="submit" variant="danger">
                {t("web.account.continue")}
              </Button>
              <Button variant="ghost" onClick={() => setOpen(false)}>
                {t("web.account.delete.keep")}
              </Button>
            </div>
          )}
          {error ? (
            <p role="alert" className="text-body-sm text-danger">
              {error}
            </p>
          ) : null}
        </form>
      ) : (
        <Button variant="secondary" className="mt-3" onClick={() => setOpen(true)}>
          {t("web.account.delete.ask")}
        </Button>
      )}
    </section>
  );
}
