import type { ApiClient } from "@toumun/api-client";
import type {
  AccountSettings,
  MyConsent,
  NotificationPreferences,
  SignedInDevice,
  SignInMethods,
  StepUpPurpose,
  StepUpSent,
} from "@toumun/contracts";
import { formatDate, formatRelativeDay } from "@toumun/utils/date";
import { formatPhone, normalizeIndianMobile } from "@toumun/utils/phone";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, Platform, StyleSheet, Switch, View } from "react-native";
import { Badge } from "../badge";
import { Button } from "../button";
import { Field } from "../field";
import { Card, Divider, Notice, SectionTitle } from "../layout";
import { OtpInput } from "../otp-input";
import { Text } from "../text";
import { color, s } from "../theme";

/*
 * Account settings blocks shared by the customer and seller apps (phase1plan.md: "Account settings (password,
 * sign-in methods, signed-in devices)", privacy "consents, download data, delete account", step-up codes for
 * sensitive actions). Each block loads its own data through the account.* procedures.
 */

const message = (e: unknown) =>
  e instanceof Error && e.message ? e.message : "Something went wrong. Please try again.";

/** A yes/no question that also works on react-native-web. */
export function confirmChoice(opts: {
  title: string;
  message: string;
  confirmText: string;
  destructive?: boolean;
  onConfirm: () => void;
}) {
  if (Platform.OS === "web") {
    if (typeof window !== "undefined" && window.confirm(`${opts.title}\n\n${opts.message}`))
      opts.onConfirm();
    return;
  }
  Alert.alert(opts.title, opts.message, [
    { text: "Cancel", style: "cancel" },
    {
      text: opts.confirmText,
      style: opts.destructive ? "destructive" : "default",
      onPress: opts.onConfirm,
    },
  ]);
}

function useLoad<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef(load);
  useEffect(() => {
    ref.current = load;
  });
  const run = useCallback(
    () =>
      ref.current().then(
        (d) => {
          setError(null);
          setData(d);
        },
        (e: unknown) => setError(message(e)),
      ),
    [],
  );
  const reload = useCallback(async () => {
    setError(null);
    await run();
  }, [run]);
  useEffect(() => {
    void run();
  }, [run]);
  return { data, setData, error, reload };
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.block}>
      <SectionTitle title={title} />
      <Card style={styles.card}>{children}</Card>
    </View>
  );
}

function ErrorLine({ text }: { text: string | null }) {
  return text ? (
    <Text variant="bodySm" tone="danger" accessibilityLiveRegion="polite">
      {text}
    </Text>
  ) : null;
}

// Step-up code -------------------------------------------------------------------------

const RESEND_AFTER = 30;

/**
 * "For your security, we'll send a code to +91 ••••• 43210". Sends on request, then shows the 6-digit input
 * (SMS autofill on both platforms). The parent reads the code through `onChange` and sends it with the action.
 */
export function StepUpCode({
  api,
  purpose,
  value,
  onChange,
}: {
  api: ApiClient;
  purpose: StepUpPurpose;
  value: string;
  onChange: (code: string) => void;
}) {
  const [sent, setSent] = useState<StepUpSent | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      setSent(await api.account.stepUpStart({ purpose }));
      onChange("");
      setLeft(RESEND_AFTER);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  if (!sent)
    return (
      <View style={styles.gap2}>
        <Text variant="bodySm" tone="ink2">
          For your security, we&rsquo;ll send a 6-digit code to the phone (or email) on your
          account.
        </Text>
        <ErrorLine text={error} />
        <Button
          title="Send security code"
          variant="secondary"
          loading={busy}
          onPress={() => void send()}
        />
      </View>
    );
  return (
    <View style={styles.gap2}>
      <Text variant="bodySm" tone="ink2">
        {`Enter the code we sent ${sent.channel === "sms" ? "by SMS to" : "by email to"} ${sent.to}.`}
      </Text>
      <OtpInput value={value} onChange={onChange} />
      {__DEV__ && sent.devCode ? (
        <Notice tone="info">{`Development mode, no SMS is sent. Your code is ${sent.devCode}.`}</Notice>
      ) : null}
      <ErrorLine text={error} />
      {left > 0 ? (
        <Text variant="caption" tone="ink3" accessibilityLiveRegion="polite">
          {`Didn't get it? You can ask again in ${left}s.`}
        </Text>
      ) : (
        <Button
          title="Send a new code"
          variant="ghost"
          size="sm"
          loading={busy}
          onPress={() => void send()}
        />
      )}
    </View>
  );
}

// Sign-in methods ------------------------------------------------------------------------

function MethodRow({
  label,
  value,
  badge,
  action,
}: {
  label: string;
  value: string;
  badge?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <View style={styles.row}>
      <View style={styles.flex}>
        <Text variant="label">{label}</Text>
        <Text variant="bodySm" tone="ink2">
          {value}
        </Text>
      </View>
      {badge}
      {action}
    </View>
  );
}

/** Phone, email, password, Google, Apple and passkeys, with "remove" for Google/Apple. */
export function SignInMethodsCard({
  api,
  methods,
  onChange,
}: {
  api: ApiClient;
  methods: SignInMethods;
  onChange: (m: SignInMethods) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"google" | "apple" | null>(null);
  function unlink(provider: "google" | "apple") {
    const name = provider === "google" ? "Google" : "Apple";
    confirmChoice({
      title: `Remove ${name} sign-in?`,
      message: `You won't be able to sign in with ${name} any more. Your other ways in stay as they are.`,
      confirmText: "Remove",
      destructive: true,
      onConfirm: () => {
        setBusy(provider);
        setError(null);
        api.account
          .unlinkMethod({ provider })
          .then(onChange)
          .catch((e: unknown) => setError(message(e)))
          .finally(() => setBusy(null));
      },
    });
  }
  const social = (provider: "google" | "apple") => {
    const m = methods[provider];
    if (m.linked)
      return (
        <Button
          title="Remove"
          variant="ghost"
          size="sm"
          loading={busy === provider}
          onPress={() => unlink(provider)}
          accessibilityLabel={`Remove ${provider === "google" ? "Google" : "Apple"} sign-in`}
        />
      );
    return <Badge tone="neutral">Not linked</Badge>;
  };
  return (
    <Block title="Ways to sign in">
      <MethodRow
        label="Mobile number"
        value={methods.phone ? formatPhone(methods.phone) : "Not added"}
        badge={methods.phone ? <Badge tone="success">Sign-in code</Badge> : undefined}
      />
      <Divider />
      <MethodRow
        label="Email"
        value={methods.email ?? "Not added"}
        badge={
          methods.email ? (
            <Badge tone={methods.emailVerified ? "success" : "warning"}>
              {methods.emailVerified ? "Confirmed" : "Not confirmed"}
            </Badge>
          ) : undefined
        }
      />
      <Divider />
      <MethodRow
        label="Password"
        value={methods.hasPassword ? "Set. Sign in with your email and password." : "Not set"}
      />
      <Divider />
      <MethodRow
        label="Google"
        value={
          methods.google.linked
            ? "Linked"
            : "To link Google, sign in on the NEIKart website and open Account settings."
        }
        action={social("google")}
      />
      {Platform.OS === "ios" || methods.apple.linked ? (
        <>
          <Divider />
          <MethodRow
            label="Apple"
            value={
              methods.apple.linked
                ? "Linked"
                : "Use “Sign in with Apple” on the sign-in screen to link it."
            }
            action={social("apple")}
          />
        </>
      ) : null}
      {methods.passkeys > 0 ? (
        <>
          <Divider />
          <MethodRow
            label="Passkeys"
            value={`${methods.passkeys} saved. Manage them on the NEIKart website.`}
          />
        </>
      ) : null}
      <ErrorLine text={error} />
    </Block>
  );
}

// Password -------------------------------------------------------------------------------

export function PasswordCard({
  api,
  methods,
  onDone,
}: {
  api: ApiClient;
  methods: SignInMethods;
  onDone: () => void;
}) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [others, setOthers] = useState(true);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (!methods.canSetPassword)
    return (
      <Block title="Password">
        <Text variant="bodySm" tone="ink2">
          You sign in with a code to your phone, so you don&rsquo;t need a password. To add one,
          first add an email and confirm it: you&rsquo;ll then sign in with that email and the
          password.
        </Text>
      </Block>
    );

  const mismatch = again.length > 0 && again !== next ? "The two passwords don't match." : null;
  const short = next.length > 0 && next.length < 8 ? "Use at least 8 characters." : null;
  const ready =
    next.length >= 8 &&
    next === again &&
    (methods.hasPassword ? current.length > 0 : code.length === 6);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.account.changePassword({
        newPassword: next,
        signOutOthers: others,
        ...(methods.hasPassword ? { currentPassword: current } : { stepUpCode: code }),
      });
      setDone(true);
      setCurrent("");
      setNext("");
      setAgain("");
      setCode("");
      onDone();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Block title={methods.hasPassword ? "Change password" : "Set a password"}>
      {methods.hasPassword ? (
        <Field
          label="Current password"
          value={current}
          onChangeText={setCurrent}
          secureTextEntry
          autoComplete="current-password"
          textContentType="password"
          autoCapitalize="none"
        />
      ) : null}
      <Field
        label="New password"
        help="At least 8 characters."
        value={next}
        onChangeText={setNext}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        autoCapitalize="none"
        error={short}
      />
      <Field
        label="New password again"
        value={again}
        onChangeText={setAgain}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        autoCapitalize="none"
        error={mismatch}
      />
      <ToggleRow
        label="Sign out my other devices"
        note="Recommended if you think someone else knows your password."
        value={others}
        onChange={setOthers}
      />
      {methods.hasPassword ? null : (
        <StepUpCode api={api} purpose="password" value={code} onChange={setCode} />
      )}
      <ErrorLine text={error} />
      {done ? <Notice tone="success">Password saved.</Notice> : null}
      <Button title="Save password" loading={busy} disabled={!ready} onPress={() => void save()} />
    </Block>
  );
}

// Phone number ---------------------------------------------------------------------------

export function PhoneChangeCard({
  api,
  currentPhone,
  onChanged,
}: {
  api: ApiClient;
  currentPhone: string | null;
  onChanged: (m: SignInMethods) => void;
}) {
  const [open, setOpen] = useState(false);
  const [raw, setRaw] = useState("");
  const [stepCode, setStepCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const phone = normalizeIndianMobile(raw);

  function reset() {
    setOpen(false);
    setRaw("");
    setStepCode("");
    setSentTo(null);
    setCode("");
    setDevCode(null);
    setError(null);
  }

  async function sendToNew() {
    if (!phone) {
      setError("Enter a 10-digit mobile number starting with 6, 7, 8 or 9.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await api.account.phoneChangeStart({ newPhone: phone, stepUpCode: stepCode });
      setSentTo(phone);
      setDevCode(r.devCode);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!sentTo) return;
    setBusy(true);
    setError(null);
    try {
      const m = await api.account.phoneChangeConfirm({
        newPhone: sentTo,
        code,
        stepUpCode: stepCode,
      });
      onChanged(m);
      reset();
      setDone(true);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Block title="Mobile number">
      <Text variant="bodySm" tone="ink2">
        {currentPhone
          ? `${formatPhone(currentPhone)} · used to sign in and for order updates.`
          : "No mobile number on this account yet."}
      </Text>
      {done ? (
        <Notice tone="success">
          Your mobile number is updated. Use the new number to sign in from now on.
        </Notice>
      ) : null}
      {!open ? (
        <Button
          title={currentPhone ? "Change mobile number" : "Add mobile number"}
          variant="secondary"
          onPress={() => {
            setDone(false);
            setOpen(true);
          }}
        />
      ) : sentTo ? (
        <View style={styles.gap2}>
          <Text
            variant="bodySm"
            tone="ink2"
          >{`Now enter the code we sent to ${formatPhone(sentTo)}.`}</Text>
          <OtpInput value={code} onChange={setCode} autoFocus />
          {__DEV__ && devCode ? (
            <Notice tone="info">{`Development mode, no SMS is sent. Your code is ${devCode}.`}</Notice>
          ) : null}
          <ErrorLine text={error} />
          <Button
            title="Confirm new number"
            loading={busy}
            disabled={code.length !== 6}
            onPress={() => void confirm()}
          />
          <Button title="Cancel" variant="ghost" onPress={reset} />
        </View>
      ) : (
        <View style={styles.gap2}>
          <Field
            label="New mobile number"
            prefix="+91"
            value={raw}
            onChangeText={setRaw}
            keyboardType="number-pad"
            autoComplete="tel"
            textContentType="telephoneNumber"
            maxLength={11}
          />
          <StepUpCode api={api} purpose="phone" value={stepCode} onChange={setStepCode} />
          <ErrorLine text={error} />
          <Button
            title="Send code to the new number"
            loading={busy}
            disabled={!phone || stepCode.length !== 6}
            onPress={() => void sendToNew()}
          />
          <Button title="Cancel" variant="ghost" onPress={reset} />
        </View>
      )}
    </Block>
  );
}

/** Sign-in methods, password and phone number together, loading the methods once. */
export function SecuritySections({
  api,
  onSignInChanged,
}: {
  api: ApiClient;
  onSignInChanged?: () => void;
}) {
  const methods = useLoad(() => api.account.signInMethods({}));
  if (methods.error)
    return (
      <Notice
        tone="danger"
        action={
          <Button
            title="Try again"
            variant="ghost"
            size="sm"
            onPress={() => void methods.reload()}
          />
        }
      >
        {methods.error}
      </Notice>
    );
  if (!methods.data)
    return (
      <Text variant="bodySm" tone="ink3">
        Loading…
      </Text>
    );
  const update = (m: SignInMethods) => {
    methods.setData(m);
    onSignInChanged?.();
  };
  return (
    <>
      <SignInMethodsCard api={api} methods={methods.data} onChange={update} />
      <PhoneChangeCard api={api} currentPhone={methods.data.phone} onChanged={update} />
      <PasswordCard api={api} methods={methods.data} onDone={() => void methods.reload()} />
    </>
  );
}

// Signed-in devices ----------------------------------------------------------------------

export function DevicesCard({ api }: { api: ApiClient }) {
  const list = useLoad(() => api.account.devices({}));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  function signOut(d: SignedInDevice) {
    confirmChoice({
      title: `Sign out ${d.label}?`,
      message: "That device will need to sign in again.",
      confirmText: "Sign out",
      destructive: true,
      onConfirm: () => {
        setBusy(d.id);
        setError(null);
        api.account
          .signOutDevice({ id: d.id })
          .then(() => list.reload())
          .catch((e: unknown) => setError(message(e)))
          .finally(() => setBusy(null));
      },
    });
  }
  function signOutOthers() {
    confirmChoice({
      title: "Sign out all other devices?",
      message: "Every phone and browser except this one will need to sign in again.",
      confirmText: "Sign out others",
      destructive: true,
      onConfirm: () => {
        setBusy("others");
        setError(null);
        api.account
          .signOutOtherDevices({})
          .then((r) => {
            setNote(
              r.signedOut
                ? `Signed out ${r.signedOut} other device${r.signedOut === 1 ? "" : "s"}. Open websites may take a few minutes to notice.`
                : "No other devices were signed in.",
            );
            return list.reload();
          })
          .catch((e: unknown) => setError(message(e)))
          .finally(() => setBusy(null));
      },
    });
  }

  return (
    <Block title="Signed-in devices">
      {list.error ? <ErrorLine text={list.error} /> : null}
      {!list.data && !list.error ? (
        <Text variant="bodySm" tone="ink3">
          Loading…
        </Text>
      ) : null}
      {list.data?.map((d, i) => (
        <View key={d.id} style={styles.gap2}>
          {i > 0 ? <Divider /> : null}
          <View style={styles.row}>
            <View style={styles.flex}>
              <Text variant="body">{d.label}</Text>
              <Text variant="caption" tone="ink3">
                {d.current
                  ? `Signed in ${formatDate(d.signedInAt)}`
                  : `Last active ${formatRelativeDay(d.lastActiveAt)} · signed in ${formatDate(d.signedInAt)}`}
              </Text>
            </View>
            {d.current ? (
              <Badge tone="navy">This device</Badge>
            ) : (
              <Button
                title="Sign out"
                variant="ghost"
                size="sm"
                loading={busy === d.id}
                onPress={() => signOut(d)}
                accessibilityLabel={`Sign out ${d.label}`}
              />
            )}
          </View>
        </View>
      ))}
      <ErrorLine text={error} />
      {note ? <Notice tone="success">{note}</Notice> : null}
      {list.data && list.data.length > 1 ? (
        <Button
          title="Sign out all other devices"
          variant="secondary"
          loading={busy === "others"}
          onPress={signOutOthers}
        />
      ) : null}
    </Block>
  );
}

// Notification choices ----------------------------------------------------------------------

export function ToggleRow({
  label,
  note,
  value,
  disabled,
  onChange,
}: {
  label: string;
  note?: string;
  value: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <View style={styles.row}>
      <View style={[styles.flex, styles.gap1]}>
        <Text variant="body" tone={disabled ? "disabled" : "ink"}>
          {label}
        </Text>
        {note ? (
          <Text variant="caption" tone="ink3">
            {note}
          </Text>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        accessibilityLabel={label}
        trackColor={{ false: color.line, true: color.navy }}
        thumbColor={color.surface}
      />
    </View>
  );
}

type Toggle = "emailOrderUpdates" | "whatsappOrderUpdates" | "marketingOptIn";

/**
 * WhatsApp opt-in and the optional offers, from account.settings. With `audience`, the per-message channel
 * switches (NotificationPreferencesCard) come first; they reload when the WhatsApp opt-in changes.
 */
export function NotificationChoicesCard({
  api,
  audience,
}: {
  api: ApiClient;
  audience?: NotificationPreferences["audience"];
}) {
  const settings = useLoad(() => api.account.settings({}));
  const [error, setError] = useState<string | null>(null);
  const data: AccountSettings | null = settings.data;
  function set(key: Toggle, value: boolean) {
    if (!data) return;
    settings.setData({ ...data, [key]: value });
    setError(null);
    api.account
      .updateSettings({ [key]: value })
      .then((next) => settings.setData(next))
      .catch((e: unknown) => {
        setError(message(e));
        void settings.reload();
      });
  }
  const choices = (
    <Block title={audience ? "WhatsApp and offers" : "Notifications"}>
      {settings.error ? <ErrorLine text={settings.error} /> : null}
      {data ? (
        <>
          {audience ? null : (
            <ToggleRow
              label="Order updates by email"
              note={data.email ? undefined : "Add an email to your account to get these."}
              value={data.emailOrderUpdates}
              disabled={!data.email}
              onChange={(v) => set("emailOrderUpdates", v)}
            />
          )}
          {data.whatsappAvailable ? (
            <ToggleRow
              label="Order updates on WhatsApp"
              value={data.whatsappOrderUpdates}
              onChange={(v) => set("whatsappOrderUpdates", v)}
            />
          ) : null}
          <ToggleRow
            label="Offers and news"
            note="Occasional deals from NEIKart. Never more than a few a month."
            value={data.marketingOptIn}
            onChange={(v) => set("marketingOptIn", v)}
          />
          <Text variant="caption" tone="ink3">
            App alerts for your orders are controlled in your phone&rsquo;s notification settings.
          </Text>
        </>
      ) : settings.error ? null : (
        <Text variant="bodySm" tone="ink3">
          Loading…
        </Text>
      )}
      <ErrorLine text={error} />
    </Block>
  );
  if (!audience) return choices;
  return (
    <>
      <NotificationPreferencesCard
        api={api}
        audience={audience}
        title="Notifications"
        reloadKey={data ? `${data.whatsappOrderUpdates}|${data.whatsappAvailable}` : null}
        hints={
          data?.whatsappAvailable
            ? { whatsapp: "Turn on WhatsApp updates below to choose these." }
            : undefined
        }
      />
      {choices}
    </>
  );
}

// Notification preferences (per kind of message × channel) ---------------------------------

type NotifyChannel = NotificationPreferences["topics"][number]["channels"][number]["channel"];
type NotifyTopic = NotificationPreferences["topics"][number]["topic"];

export const NOTIFY_CHANNEL_NAME: Record<NotifyChannel, string> = {
  push: "App notifications",
  whatsapp: "WhatsApp",
  email: "Email",
  sms: "SMS",
};

const NOTIFY_HINT: Record<NotifyChannel, string> = {
  push: "Allow notifications for this app in your phone's settings to get these.",
  whatsapp: "WhatsApp isn't switched on yet.",
  email: "Add an email to your account to get these.",
  sms: "Needs a mobile number on your account.",
};

/**
 * Which messages reach you where (phase1plan.md 9.6): one group per kind of message with a switch per channel.
 * Locked kinds (delivery code, payments, payouts) show on and can't be changed. Saves each switch straight
 * away and puts it back if the save fails.
 */
export function NotificationPreferencesCard({
  api,
  audience,
  title = "Which messages, where",
  hints,
  reloadKey,
}: {
  api: ApiClient;
  audience: NotificationPreferences["audience"];
  title?: string;
  /** Overrides for the line under a channel that can't be used yet. */
  hints?: Partial<Record<NotifyChannel, string>>;
  /** Change it to load again (e.g. after the WhatsApp opt-in changes). */
  reloadKey?: unknown;
}) {
  const prefs = useLoad(() => api.notifications.preferences({ audience }));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const { reload } = prefs;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    void reload();
  }, [reloadKey, reload]);

  const data = prefs.data;
  function toggle(topic: NotifyTopic, channel: NotifyChannel, enabled: boolean) {
    if (!data) return;
    const before = data;
    setBusy(`${topic}:${channel}`);
    setError(null);
    prefs.setData({
      ...data,
      topics: data.topics.map((t) =>
        t.topic === topic
          ? {
              ...t,
              channels: t.channels.map((c) => (c.channel === channel ? { ...c, enabled } : c)),
            }
          : t,
      ),
    });
    api.notifications
      .setPreference({ audience, topic, channel, enabled })
      .then((next) => prefs.setData(next))
      .catch((e: unknown) => {
        prefs.setData(before);
        setError(message(e));
      })
      .finally(() => setBusy(null));
  }

  return (
    <Block title={title}>
      <Text variant="bodySm" tone="ink2">
        Everything also appears in Notifications in the app and on the website. That list is always
        on.
      </Text>
      {prefs.error && !data ? (
        <>
          <ErrorLine text={prefs.error} />
          <Button title="Try again" variant="secondary" size="sm" onPress={() => void reload()} />
        </>
      ) : null}
      {data ? (
        data.topics.map((t, i) => (
          <View key={t.topic} style={styles.gap2}>
            {i > 0 ? <Divider /> : null}
            <View style={styles.gap1}>
              <Text variant="label">{t.label}</Text>
              <Text variant="caption" tone="ink3">
                {t.description}
              </Text>
              {t.locked ? (
                <Text variant="caption" tone="ink2">
                  Needed to complete your orders, so these can&rsquo;t be turned off.
                </Text>
              ) : null}
            </View>
            {t.channels.map((c) => {
              const name = NOTIFY_CHANNEL_NAME[c.channel];
              const on = t.locked ? true : c.enabled && c.available;
              const disabled = t.locked || !c.available || busy === `${t.topic}:${c.channel}`;
              const hint =
                !c.available && !t.locked ? (hints?.[c.channel] ?? NOTIFY_HINT[c.channel]) : null;
              return (
                <View key={c.channel} style={styles.row}>
                  <View style={[styles.flex, styles.gap1]}>
                    <Text variant="bodySm" tone={!c.available && !t.locked ? "disabled" : "ink"}>
                      {name}
                    </Text>
                    {hint ? (
                      <Text variant="caption" tone="ink3">
                        {hint}
                      </Text>
                    ) : null}
                  </View>
                  <Switch
                    value={on}
                    onValueChange={(v) => toggle(t.topic, c.channel, v)}
                    disabled={disabled}
                    accessibilityRole="switch"
                    accessibilityLabel={`${name} for ${t.label}`}
                    accessibilityHint={t.locked ? "Can't be turned off" : (hint ?? undefined)}
                    trackColor={{ false: color.line, true: color.navy }}
                    thumbColor={color.surface}
                  />
                </View>
              );
            })}
          </View>
        ))
      ) : prefs.error ? null : (
        <Text variant="bodySm" tone="ink3">
          Loading…
        </Text>
      )}
      <ErrorLine text={error} />
    </Block>
  );
}

// Privacy ---------------------------------------------------------------------------------

export function ConsentsCard({ api, onChanged }: { api: ApiClient; onChanged?: () => void }) {
  const list = useLoad(() => api.account.consents({}));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  function withdraw(c: MyConsent) {
    confirmChoice({
      title: "Withdraw this consent?",
      message: `"${c.label}" will stop from now on. You can switch it back on at any time.`,
      confirmText: "Withdraw",
      onConfirm: () => {
        setBusy(c.id);
        setError(null);
        api.account
          .withdrawConsent({ id: c.id })
          .then((next) => {
            list.setData(next);
            onChanged?.();
          })
          .catch((e: unknown) => setError(message(e)))
          .finally(() => setBusy(null));
      },
    });
  }
  return (
    <Block title="What you've agreed to">
      {list.error ? <ErrorLine text={list.error} /> : null}
      {list.data?.length === 0 ? (
        <Text variant="bodySm" tone="ink2">
          Nothing recorded yet.
        </Text>
      ) : null}
      {list.data?.map((c, i) => (
        <View key={c.id} style={styles.gap2}>
          {i > 0 ? <Divider /> : null}
          <View style={styles.row}>
            <View style={styles.flex}>
              <Text variant="body">{c.label}</Text>
              <Text variant="caption" tone="ink3">
                {c.withdrawnAt
                  ? `Given ${formatDate(c.givenAt)} · withdrawn ${formatDate(c.withdrawnAt)}`
                  : `Given ${formatDate(c.givenAt)} · version ${c.noticeVersion} · on the ${c.channel === "app" ? "app" : "website"}`}
              </Text>
            </View>
            {c.canWithdraw ? (
              <Button
                title="Withdraw"
                variant="ghost"
                size="sm"
                loading={busy === c.id}
                onPress={() => withdraw(c)}
                accessibilityLabel={`Withdraw ${c.label}`}
              />
            ) : c.withdrawnAt ? (
              <Badge tone="neutral">Withdrawn</Badge>
            ) : null}
          </View>
        </View>
      ))}
      <Text variant="caption" tone="ink3">
        The Terms of Use and Privacy Notice can&rsquo;t be withdrawn on their own, because the
        account can&rsquo;t work without them. To stop using NEIKart, ask us to delete your account
        below.
      </Text>
      <ErrorLine text={error} />
    </Block>
  );
}

/** "Download my data": the app decides how to hand over the file (share sheet). */
export function DataExportCard({
  api,
  onExport,
}: {
  api: ApiClient;
  onExport: (fileName: string, json: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setBusy(true);
    setError(null);
    try {
      const r = await api.account.exportData({});
      await onExport(r.fileName, r.json);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Block title="Download my data">
      <Text variant="bodySm" tone="ink2">
        A copy of everything NEIKart holds about your account (profile, addresses, orders, reviews,
        consents and devices) as one JSON file you can save or send.
      </Text>
      <ErrorLine text={error} />
      <Button
        title="Download my data"
        variant="secondary"
        loading={busy}
        onPress={() => void run()}
      />
    </Block>
  );
}

const DELETION_STATUS: Record<string, string> = {
  open: "Received",
  acknowledged: "Being looked at",
  resolved: "Completed",
  closed: "Closed",
};

/** Account deletion request (reviewed by the team, not instant), confirmed with a step-up code. */
export function DeleteAccountCard({
  api,
  request,
  onRequested,
  extraNote,
}: {
  api: ApiClient;
  request: AccountSettings["deletionRequest"];
  onRequested: () => void;
  extraNote?: string;
}) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ticketNo, setTicketNo] = useState<string | null>(null);

  function submit() {
    confirmChoice({
      title: "Request account deletion?",
      message:
        "Our team will verify it's you and close your account within 30 days. Orders on the way must finish first.",
      confirmText: "Send request",
      destructive: true,
      onConfirm: () => {
        setBusy(true);
        setError(null);
        api.account
          .requestDeletion({ stepUpCode: code })
          .then((r) => {
            setTicketNo(r.ticketNo);
            setOpen(false);
            onRequested();
          })
          .catch((e: unknown) => setError(message(e)))
          .finally(() => setBusy(false));
      },
    });
  }

  const bullets = [
    "We call or message the phone number on your account to check it's really you.",
    "Your personal data (name, saved addresses, phone number and email) is erased or anonymised.",
    "Invoices and order records are kept only for as long as the law requires (GST and tax rules), then deleted.",
    "Orders that are still on the way must be delivered or cancelled first.",
    ...(extraNote ? [extraNote] : []),
  ];
  return (
    <Block title="Delete my account">
      <Text variant="bodySm" tone="ink2">
        Deleting your account is a request that our team reviews, usually within 30 days. It
        isn&rsquo;t instant.
      </Text>
      {bullets.map((b) => (
        <View key={b} style={styles.bullet}>
          <Text variant="bodySm" tone="ink2">
            •
          </Text>
          <Text variant="bodySm" tone="ink2" style={styles.flex}>
            {b}
          </Text>
        </View>
      ))}
      {ticketNo ? (
        <Notice tone="success">{`Request received. Your ticket number is ${ticketNo}. We'll contact you to verify.`}</Notice>
      ) : null}
      {request ? (
        <Notice tone="info">{`Deletion requested on ${formatDate(request.createdAt)} · Ticket ${request.ticketNo} · ${DELETION_STATUS[request.status] ?? request.status}`}</Notice>
      ) : ticketNo ? null : open ? (
        <View style={styles.gap2}>
          <StepUpCode api={api} purpose="delete" value={code} onChange={setCode} />
          <ErrorLine text={error} />
          <Button
            title="Request account deletion"
            variant="danger"
            loading={busy}
            disabled={code.length !== 6}
            onPress={submit}
          />
          <Button title="Cancel" variant="ghost" onPress={() => setOpen(false)} />
        </View>
      ) : (
        <Button title="Request account deletion" variant="danger" onPress={() => setOpen(true)} />
      )}
    </Block>
  );
}

const styles = StyleSheet.create({
  block: { gap: s(3) },
  card: { gap: s(3) },
  row: { flexDirection: "row", alignItems: "center", gap: s(3) },
  flex: { flex: 1 },
  gap1: { gap: 2 },
  gap2: { gap: s(2) },
  bullet: { flexDirection: "row", gap: s(2) },
});
