import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import Animated, {
  useReducedMotion,
  withTiming,
  type LayoutAnimation,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import * as AppleAuthentication from "expo-apple-authentication";
import * as Haptics from "expo-haptics";
import { Fingerprint } from "phosphor-react-native/src/icons/Fingerprint";
import type { AppMessageKey as MessageKey, AppTranslate as Translate } from "@toumun/i18n/app";
import { useAppT as useT } from "@toumun/i18n/app";
import { formatPhone, normalizeIndianMobile } from "@toumun/utils/phone";
import {
  Button,
  Field,
  Notice,
  OtpInput,
  SelvedgeStripe,
  Text,
  color,
  fontFamily,
  gutter,
  radius,
  s,
} from "@toumun/ui-native";
import {
  hasPasskeyOnDevice,
  markJustSignedIn,
  passkeySignInLabel,
  passkeysAvailable,
  signInWithPasskey,
} from "../lib/passkey";
import { MIN_PASSWORD_LENGTH } from "@toumun/domain";
import { useSensitiveScreen } from "../lib/screen-privacy";

/*
 * One sign-in / sign-up flow for the app, in one left-aligned column (phase1plan.md sign-in order):
 * title, one-line subtitle, "Continue with Google", "Sign in with Apple" (iPhone only), then under an "or"
 * divider [Mobile number | Email], the fields and the main button, and the Terms/Privacy line.
 *
 * Mobile: 2 steps (number → 6-digit code). A new number, Google or Apple account is only created after the
 * consent step (unticked "I agree" box; marketing is a separate, optional box): the API answers
 * {consentRequired} and the same sign-in is sent again with the consent.
 * Email: [Sign in | Create account] switch in place; forgot password and "check your inbox" stay on this screen.
 * Passkeys (lib/passkey.ts): someone who made one on this phone sees "Sign in with fingerprint / Face ID" first;
 * every other sign-in is followed by the "Sign in faster next time" offer (auth context).
 */

export type Consent = { marketing: boolean };
export type NeedsConsent = { consentRequired: true };
type Outcome = string | null | NeedsConsent;
const needsConsent = (r: Outcome): r is NeedsConsent => typeof r === "object" && r !== null;

export interface AuthAdapter {
  sendOtp: (phone: string) => Promise<void>;
  /** Returns the session token, or NeedsConsent for a new number (then called again with the consent). */
  verifyOtp: (phone: string, code: string, consent?: Consent) => Promise<string | NeedsConsent>;
  devOtp: (phone: string) => Promise<string | null>;
  signInWithEmail: (email: string, password: string) => Promise<string>;
  signUpWithEmail: (input: { name: string; email: string; password: string }) => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  fetchAuthOptions: () => Promise<{ google: boolean; apple: boolean }>;
  /** Session token, null when the person closed the browser, or NeedsConsent for a new account. */
  signInWithGoogle: (consent?: Consent) => Promise<Outcome>;
  /** True only on iOS devices that have Sign in with Apple. */
  appleAvailable: () => Promise<boolean>;
  /** Without consent: opens Apple's sheet. With consent: resends the last Apple sign-in. */
  signInWithApple: (consent?: Consent) => Promise<Outcome>;
}

export type LegalDoc = "terms" | "privacy";

export type AuthMethod = "phone" | "email";
type EmailMode = "signin" | "signup" | "forgot";
type Sent = { kind: "verify" | "reset"; email: string };

export interface AuthFlowProps {
  title: string;
  subtitle: string;
  adapter: AuthAdapter;
  /** Saves the token and moves on. */
  onSignedIn: (token: string) => Promise<void>;
  /** Website for the Terms of Use and Privacy Notice links. */
  siteUrl: string;
  /** Opens the Terms or Privacy page (in-app browser). Defaults to the phone's browser at siteUrl. */
  openLegal?: (doc: LegalDoc) => void;
  initialMethod?: AuthMethod;
  /** Shown above the form, e.g. after an email was confirmed. */
  notice?: string | null;
  /** Small print at the bottom (e.g. where shoppers should go instead). */
  footer?: ReactNode;
  /** False when the screen has a navigation header above it (the header already clears the status bar). */
  topInset?: boolean;
}

const RESEND_AFTER = 30;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const message = (e: unknown, fallback: string) =>
  e instanceof Error && e.message ? e.message : fallback;

const MARK = "\u0001";
/**
 * A message whose {placeholders} are inline elements (the Terms and Privacy links), so each language keeps
 * its own word order around them.
 */
function richMessage(t: Translate, key: MessageKey, parts: Record<string, ReactNode>): ReactNode[] {
  const marks = Object.fromEntries(Object.keys(parts).map((k) => [k, `${MARK}${k}${MARK}`]));
  return t(key, marks)
    .split(MARK)
    .map((piece, i) => <Fragment key={i}>{i % 2 ? parts[piece] : piece}</Fragment>);
}

/** The Terms of Use and Privacy Notice links inside a sentence. */
function legalLinks(
  t: Translate,
  openLegal: (doc: LegalDoc) => void,
  variant: "caption" | "bodySm",
): Record<"terms" | "privacy", ReactNode> {
  return {
    terms: (
      <Text
        variant={variant}
        style={styles.link}
        accessibilityRole="link"
        onPress={() => openLegal("terms")}
      >
        {t("app.auth.termsOfUse")}
      </Text>
    ),
    privacy: (
      <Text
        variant={variant}
        style={styles.link}
        accessibilityRole="link"
        onPress={() => openLegal("privacy")}
      >
        {t("app.auth.privacyNotice")}
      </Text>
    ),
  };
}

/** Fades in with a 12px rise, 200ms. Nothing moves when the phone asks for reduced motion. */
function useEnter(): (() => LayoutAnimation) | undefined {
  const reduced = useReducedMotion();
  if (reduced) return undefined;
  return () => {
    "worklet";
    return {
      initialValues: { opacity: 0, transform: [{ translateY: 12 }] },
      animations: {
        opacity: withTiming(1, { duration: 200 }),
        transform: [{ translateY: withTiming(0, { duration: 200 }) }],
      },
    };
  };
}

const success = () =>
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);

/** A sign-in that wasn't a passkey: the auth context may now offer one. */
const signedInWithoutPasskey = () => {
  success();
  markJustSignedIn();
};

export function AuthFlow({
  title,
  subtitle,
  adapter,
  onSignedIn,
  siteUrl,
  openLegal: openLegalProp,
  initialMethod = "phone",
  notice,
  footer,
  topInset = true,
}: AuthFlowProps) {
  useSensitiveScreen("auth-code");
  const t = useT();
  const insets = useSafeAreaInsets();
  const enter = useEnter();
  const openLegal =
    openLegalProp ?? ((doc: LegalDoc) => void Linking.openURL(`${siteUrl}/legal/${doc}`));
  const [method, setMethod] = useState<AuthMethod>(initialMethod);
  const [options, setOptions] = useState({ google: false, apple: false });
  const [appleShown, setAppleShown] = useState(false);
  const [socialBusy, setSocialBusy] = useState<"google" | "apple" | "passkey" | null>(null);
  /** This phone has a passkey for NEIKart and passkeys are set up: offer it first. */
  const [passkeyFirst, setPasskeyFirst] = useState(false);
  const [socialError, setSocialError] = useState<string | null>(null);
  const [codeFor, setCodeFor] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  /** A new account waiting for the consent step: how to finish the same sign-in with it. */
  const [consentFor, setConsentFor] = useState<((c: Consent) => Promise<Outcome>) | null>(null);

  useEffect(() => {
    let live = true;
    void adapter.fetchAuthOptions().then((o) => live && setOptions(o));
    void adapter.appleAvailable().then((a) => live && setAppleShown(a));
    void Promise.all([passkeysAvailable(), hasPasskeyOnDevice()]).then(
      ([ok, mine]) => live && setPasskeyFirst(ok && mine),
    );
    return () => {
      live = false;
    };
  }, [adapter]);

  /** Token → signed in; NeedsConsent → consent step that retries with `retry`; null → stay. */
  async function settle(result: Outcome, retry: (c: Consent) => Promise<Outcome>) {
    if (result === null) return;
    if (needsConsent(result)) {
      setConsentFor(() => retry);
      return;
    }
    signedInWithoutPasskey();
    await onSignedIn(result);
  }

  async function onPasskey() {
    setSocialBusy("passkey");
    setSocialError(null);
    try {
      const token = await signInWithPasskey();
      if (token) {
        success();
        await onSignedIn(token);
      }
    } catch (e) {
      setSocialError(message(e, t("app.passkey.didntWork")));
      // Gone from the phone or the account: show the other ways in as usual.
      if (!(await hasPasskeyOnDevice())) setPasskeyFirst(false);
    } finally {
      setSocialBusy(null);
    }
  }

  async function onSocial(kind: "google" | "apple") {
    // Always shown (Apple: on iPhone); until the server keys are set it explains instead of failing.
    if (!options[kind]) {
      setSocialError(t(kind === "google" ? "app.auth.googleOff" : "app.auth.appleOff"));
      return;
    }
    const run = kind === "google" ? adapter.signInWithGoogle : adapter.signInWithApple;
    setSocialBusy(kind);
    setSocialError(null);
    try {
      await settle(await run(), (c) => run(c));
    } catch (e) {
      setSocialError(
        message(e, t(kind === "google" ? "app.auth.googleUnfinished" : "app.auth.appleUnfinished")),
      );
    } finally {
      setSocialBusy(null);
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        contentContainerStyle={[
          styles.body,
          {
            paddingTop: (topInset ? insets.top : 0) + s(topInset ? 8 : 6),
            paddingBottom: insets.bottom + s(8),
          },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {consentFor ? (
          <Animated.View key="consent" entering={enter} style={styles.column}>
            <ConsentStep
              title={t("app.auth.createTitle")}
              subtitle={t("app.auth.createSub")}
              openLegal={openLegal}
              submitLabel={t("app.auth.agreeContinue")}
              onAgree={async (c) => {
                const result = await consentFor(c);
                if (result === null || needsConsent(result))
                  throw new Error(t("app.auth.signInUnfinished"));
                setConsentFor(null);
                signedInWithoutPasskey();
                await onSignedIn(result);
              }}
              onCancel={() => {
                setConsentFor(null);
                setCodeFor(null);
              }}
            />
          </Animated.View>
        ) : sent ? (
          <Animated.View key="sent" entering={enter} style={styles.column}>
            <CheckInbox sent={sent} onBack={() => setSent(null)} />
          </Animated.View>
        ) : codeFor ? (
          <Animated.View key="code" entering={enter} style={styles.column}>
            <CodeStep
              phone={codeFor}
              adapter={adapter}
              onEdit={() => setCodeFor(null)}
              onSettled={settle}
            />
          </Animated.View>
        ) : (
          <Animated.View key="entry" entering={enter} style={styles.column}>
            <View style={styles.head}>
              <Text variant="h1" accessibilityRole="header">
                {title}
              </Text>
              <Text variant="body" tone="ink2">
                {subtitle}
              </Text>
            </View>
            {notice ? <Notice tone="success">{notice}</Notice> : null}
            <View style={styles.column}>
              {passkeyFirst ? (
                <Button
                  title={passkeySignInLabel(t)}
                  icon={<Fingerprint size={20} color={color.white} />}
                  onPress={() => void onPasskey()}
                  loading={socialBusy === "passkey"}
                  disabled={socialBusy !== null}
                  full
                />
              ) : null}
              <Button
                title={t("app.auth.continueGoogle")}
                variant="secondary"
                icon={<GoogleMark />}
                onPress={() => void onSocial("google")}
                loading={socialBusy === "google"}
                disabled={socialBusy !== null}
                full
              />
              {appleShown ? (
                <AppleAuthentication.AppleAuthenticationButton
                  buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
                  buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
                  cornerRadius={radius.sm}
                  style={styles.apple}
                  onPress={() => {
                    if (socialBusy === null) void onSocial("apple");
                  }}
                />
              ) : null}
              {socialError ? (
                <Text variant="bodySm" tone="danger" accessibilityLiveRegion="polite">
                  {socialError}
                </Text>
              ) : null}
              <View
                style={styles.divider}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                <View style={styles.rule} />
                <Text variant="caption" tone="ink3">
                  {t("app.auth.or")}
                </Text>
                <View style={styles.rule} />
              </View>
            </View>
            <Segmented
              label={t("app.auth.signInWith")}
              options={[
                { value: "phone", label: t("app.auth.mobileNumber") },
                { value: "email", label: t("app.auth.email") },
              ]}
              value={method}
              onChange={(m) => setMethod(m)}
            />
            <Animated.View key={method} entering={enter} style={styles.column}>
              {method === "phone" ? (
                <PhoneStep adapter={adapter} onSent={(p) => setCodeFor(p)} />
              ) : (
                <EmailForm
                  adapter={adapter}
                  openLegal={openLegal}
                  onSignedIn={onSignedIn}
                  onSent={(x) => setSent(x)}
                />
              )}
            </Animated.View>
            <Text variant="caption" tone="ink3">
              {richMessage(t, "app.auth.continueAgree", legalLinks(t, openLegal, "caption"))}
            </Text>

            {footer}
          </Animated.View>
        )}
      </ScrollView>
      <SelvedgeStripe />
    </KeyboardAvoidingView>
  );
}

/* ---------- Mobile ---------- */

function PhoneStep({ adapter, onSent }: { adapter: AuthAdapter; onSent: (phone: string) => void }) {
  const t = useT();
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const e164 = normalizeIndianMobile(phone);
    if (!e164) return setError(t("app.auth.phoneInvalid"));
    setBusy(true);
    setError(null);
    try {
      await adapter.sendOtp(e164);
      onSent(e164);
    } catch (e) {
      setError(message(e, t("app.auth.sendFailed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Text variant="caption" tone="ink3">
        {t("app.auth.step1")}
      </Text>
      <Field
        testID="phone-input"
        label={t("app.auth.mobileNumber")}
        prefix="+91"
        help={t("app.auth.phoneHelp")}
        value={phone}
        onChangeText={(v) => setPhone(v.replace(/\D/g, "").slice(0, 10))}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        maxLength={10}
        error={error}
        returnKeyType="send"
        onSubmitEditing={submit}
      />
      <Button title={t("app.auth.sendCode")} onPress={submit} loading={busy} full />
    </>
  );
}

function CodeStep({
  phone,
  adapter,
  onEdit,
  onSettled,
}: {
  phone: string;
  adapter: AuthAdapter;
  onEdit: () => void;
  onSettled: (result: Outcome, retry: (c: Consent) => Promise<Outcome>) => Promise<void>;
}) {
  const t = useT();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [left, setLeft] = useState(RESEND_AFTER);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const tick = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
  };

  // The step mounts with a fresh countdown (left starts at RESEND_AFTER).
  useEffect(() => {
    tick();
    if (__DEV__) void adapter.devOtp(phone).then(setHint);
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phone]);

  async function verify(value = code) {
    if (value.length !== 6 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await adapter.verifyOtp(phone, value);
      // A new number: the same code is sent again from the consent step.
      await onSettled(result, (c) => adapter.verifyOtp(phone, value, c));
      if (needsConsent(result)) setBusy(false);
    } catch (e) {
      setError(message(e, t("app.auth.codeDidntWork")));
      setBusy(false);
    }
  }

  async function resend() {
    setError(null);
    setCode("");
    try {
      await adapter.sendOtp(phone);
      setLeft(RESEND_AFTER);
      tick();
      if (__DEV__) void adapter.devOtp(phone).then(setHint);
    } catch (e) {
      setError(message(e, t("app.auth.resendFailed")));
    }
  }

  return (
    <>
      <View style={styles.head}>
        <Text variant="caption" tone="ink3">
          {t("app.auth.step2")}
        </Text>
        <Text variant="h1" accessibilityRole="header">
          {t("app.auth.enterCode")}
        </Text>
        <View style={styles.inline}>
          <Text variant="body" tone="ink2" style={styles.shrink}>
            {t("app.auth.codeSentTo", { phone: formatPhone(phone) })}
          </Text>
          <LinkButton
            label={t("app.auth.edit")}
            accessibilityLabel={t("app.auth.editPhone")}
            onPress={onEdit}
          />
        </View>
      </View>
      <View>
        <Text variant="label" style={styles.label}>
          {t("app.auth.codeLabel")}
        </Text>
        <OtpInput
          length={6}
          value={code}
          onChange={(v) => {
            setCode(v);
            if (v.length === 6) void verify(v);
          }}
          autoFocus
        />
        {error ? (
          <Text variant="bodySm" tone="danger" style={styles.note} accessibilityLiveRegion="polite">
            {error}
          </Text>
        ) : null}
      </View>
      {hint ? <Notice tone="info">{`Development build: the code is ${hint}`}</Notice> : null}
      <Button
        title={t("app.auth.verify")}
        onPress={() => void verify()}
        loading={busy}
        disabled={code.length !== 6}
        full
      />
      <Button
        title={left > 0 ? t("app.auth.resendIn", { seconds: left }) : t("app.auth.resend")}
        variant="ghost"
        onPress={resend}
        disabled={left > 0}
        full
      />
    </>
  );
}

/* ---------- Email ---------- */

function EmailForm({
  adapter,
  openLegal,
  onSignedIn,
  onSent,
}: {
  adapter: AuthAdapter;
  openLegal: (doc: LegalDoc) => void;
  onSignedIn: (token: string) => Promise<void>;
  onSent: (sent: Sent) => void;
}) {
  const t = useT();
  const enter = useEnter();
  const [mode, setMode] = useState<EmailMode>("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{
    name?: string;
    email?: string;
    password?: string;
    agree?: string;
    form?: string;
  }>({});

  const go = (m: EmailMode) => {
    setMode(m);
    setErrors({});
  };

  async function submit() {
    const e = email.trim().toLowerCase();
    const next: typeof errors = {};
    if (mode === "signup" && name.trim().length < 2) next.name = t("app.auth.enterName");
    if (!EMAIL_RE.test(e)) next.email = t("app.auth.invalidEmail");
    if (mode === "signin" && !password) next.password = t("app.auth.enterPassword");
    if (mode === "signup" && password.length < MIN_PASSWORD_LENGTH) next.password = t("app.auth.passwordMin");
    if (mode === "signup" && !agree) next.agree = t("app.auth.mustAgree");
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      if (mode === "signin") {
        const token = await adapter.signInWithEmail(e, password);
        signedInWithoutPasskey();
        await onSignedIn(token);
        return;
      }
      if (mode === "signup") {
        await adapter.signUpWithEmail({ name: name.trim(), email: e, password });
        success();
        onSent({ kind: "verify", email: e });
      } else {
        await adapter.requestPasswordReset(e);
        success();
        onSent({ kind: "reset", email: e });
      }
      setBusy(false);
    } catch (err) {
      const msg = message(err, t("app.error.generic"));
      setBusy(false);
      const code = (err as { code?: string } | null)?.code;
      if (code === "EMAIL_NOT_VERIFIED" || /confirm your email/i.test(msg))
        onSent({ kind: "verify", email: e });
      else setErrors({ form: msg });
    }
  }

  if (mode === "forgot") {
    return (
      <Animated.View key="forgot" entering={enter} style={styles.column}>
        <View style={styles.head}>
          <Text variant="h3">{t("app.auth.resetTitle")}</Text>
          <Text variant="bodySm" tone="ink2">
            {t("app.auth.resetBody")}
          </Text>
        </View>
        <EmailField
          value={email}
          onChange={setEmail}
          error={errors.email ?? errors.form}
          onSubmit={submit}
        />
        <Button title={t("app.auth.sendResetLink")} onPress={submit} loading={busy} full />
        <Button
          title={t("app.auth.backToSignIn")}
          variant="ghost"
          onPress={() => go("signin")}
          full
        />
      </Animated.View>
    );
  }

  return (
    <>
      <Segmented
        label={t("app.auth.email")}
        size="sm"
        options={[
          { value: "signin", label: t("account.signIn") },
          { value: "signup", label: t("app.auth.createAccount") },
        ]}
        value={mode}
        onChange={(m) => go(m)}
      />
      <Animated.View key={mode} entering={enter} style={styles.column}>
        {mode === "signup" ? (
          <Field
            label={t("app.auth.yourName")}
            value={name}
            onChangeText={setName}
            autoComplete="name"
            textContentType="name"
            autoCapitalize="words"
            maxLength={60}
            error={errors.name}
          />
        ) : null}
        <EmailField value={email} onChange={setEmail} error={errors.email} />
        <PasswordField
          value={password}
          onChange={setPassword}
          isNew={mode === "signup"}
          error={errors.password}
          onForgot={mode === "signin" ? () => go("forgot") : undefined}
          onSubmit={submit}
        />
        {mode === "signup" ? (
          <View>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: agree }}
              onPress={() => setAgree((a) => !a)}
              style={styles.agree}
            >
              <View style={[styles.box, agree ? styles.boxOn : null]}>
                {agree ? <Text style={styles.tick}>✓</Text> : null}
              </View>
              <Text variant="bodySm" style={styles.shrink}>
                {richMessage(t, "app.auth.iAgree", legalLinks(t, openLegal, "bodySm"))}
              </Text>
            </Pressable>
            {errors.agree ? (
              <Text
                variant="bodySm"
                tone="danger"
                style={styles.note}
                accessibilityLiveRegion="polite"
              >
                {errors.agree}
              </Text>
            ) : null}
          </View>
        ) : null}
        {errors.form ? <Notice tone="danger">{errors.form}</Notice> : null}
        <Button
          title={mode === "signin" ? t("account.signIn") : t("app.auth.createAccount")}
          onPress={submit}
          loading={busy}
          full
        />
      </Animated.View>
    </>
  );
}

/* ---------- Consent (phase1plan.md 9.9) ---------- */

function Checkbox({
  checked,
  onToggle,
  children,
  label,
}: {
  checked: boolean;
  onToggle: () => void;
  children: ReactNode;
  label: string;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      onPress={onToggle}
      style={styles.agree}
    >
      <View style={[styles.box, checked ? styles.boxOn : null]}>
        {checked ? <Text style={styles.tick}>✓</Text> : null}
      </View>
      <Text variant="bodySm" style={styles.shrink}>
        {children}
      </Text>
    </Pressable>
  );
}

/**
 * "I agree to the Terms of Use and the Privacy Notice" (never pre-ticked) plus the separate, optional
 * marketing choice. Used before a new account is created, and after sign-in when the terms have changed.
 */
export function ConsentStep({
  title,
  subtitle,
  openLegal,
  onAgree,
  onCancel,
  cancelLabel,
  submitLabel,
}: {
  title: string;
  subtitle: string;
  openLegal: (doc: LegalDoc) => void;
  onAgree: (c: Consent) => Promise<void>;
  onCancel?: () => void;
  cancelLabel?: string;
  submitLabel?: string;
}) {
  const t = useT();
  const [agree, setAgree] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!agree) return setError(t("app.auth.mustAgree"));
    setBusy(true);
    setError(null);
    try {
      await onAgree({ marketing });
    } catch (e) {
      setError(message(e, t("app.error.generic")));
      setBusy(false);
    }
  }

  return (
    <>
      <View style={styles.head}>
        <Text variant="h1" accessibilityRole="header">
          {title}
        </Text>
        <Text variant="body" tone="ink2">
          {subtitle}
        </Text>
      </View>
      <View>
        <Checkbox
          checked={agree}
          onToggle={() => setAgree((a) => !a)}
          label={t("app.auth.iAgreeLabel")}
        >
          {richMessage(t, "app.auth.iAgree", legalLinks(t, openLegal, "bodySm"))}
        </Checkbox>
        {error ? (
          <Text variant="bodySm" tone="danger" style={styles.note} accessibilityLiveRegion="polite">
            {error}
          </Text>
        ) : null}
      </View>
      <Checkbox
        checked={marketing}
        onToggle={() => setMarketing((m) => !m)}
        label={t("app.auth.marketingLabel")}
      >
        <Text variant="bodySm" tone="ink2">
          {t("app.auth.marketing")}
        </Text>
      </Checkbox>
      <Button
        title={submitLabel ?? t("app.auth.continue")}
        onPress={() => void submit()}
        loading={busy}
        full
      />
      {onCancel ? (
        <Button title={cancelLabel ?? t("app.auth.back")} variant="ghost" onPress={onCancel} full />
      ) : null}
    </>
  );
}

/**
 * Full-screen step shown after sign-in when the Terms or Privacy Notice changed since the person last
 * agreed (account.me → consentRequired). "Sign out" is the way out for someone who doesn't agree.
 */
export function ConsentGate({
  visible,
  openLegal,
  onAgree,
  onSignOut,
}: {
  visible: boolean;
  openLegal: (doc: LegalDoc) => void;
  onAgree: (c: Consent) => Promise<void>;
  onSignOut: () => void;
}) {
  const t = useT();
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={() => undefined}
    >
      <ScrollView
        style={styles.flex}
        contentContainerStyle={[
          styles.body,
          { paddingTop: insets.top + s(8), paddingBottom: insets.bottom + s(8) },
        ]}
      >
        <View style={styles.column}>
          <ConsentStep
            title={t("app.auth.updatedTitle")}
            subtitle={t("app.auth.updatedSub")}
            openLegal={openLegal}
            onAgree={onAgree}
            onCancel={onSignOut}
            cancelLabel={t("account.signOut")}
          />
        </View>
      </ScrollView>
    </Modal>
  );
}

function CheckInbox({ sent, onBack }: { sent: Sent; onBack: () => void }) {
  const t = useT();
  return (
    <>
      <View style={styles.head}>
        <Text variant="h1" accessibilityRole="header">
          {t("app.auth.checkInbox")}
        </Text>
        <Text variant="body" tone="ink2">
          {t(sent.kind === "verify" ? "app.auth.sentVerify" : "app.auth.sentReset", {
            email: sent.email,
          })}
        </Text>
      </View>
      <Text variant="bodySm" tone="ink3">
        {t("app.auth.nothingYet")}
      </Text>
      <Button title={t("app.auth.backToSignIn")} onPress={onBack} full />
    </>
  );
}

function EmailField({
  value,
  onChange,
  error,
  onSubmit,
}: {
  value: string;
  onChange: (v: string) => void;
  error?: string;
  onSubmit?: () => void;
}) {
  const t = useT();
  return (
    <Field
      label={t("app.auth.email")}
      value={value}
      onChangeText={onChange}
      keyboardType="email-address"
      autoComplete="email"
      textContentType="emailAddress"
      autoCapitalize="none"
      autoCorrect={false}
      error={error}
      returnKeyType={onSubmit ? "send" : "next"}
      onSubmitEditing={onSubmit}
    />
  );
}

/** Like Field, with "Forgot password?" on the label line and a show/hide switch. */
function PasswordField({
  value,
  onChange,
  isNew,
  error,
  onForgot,
  onSubmit,
}: {
  value: string;
  onChange: (v: string) => void;
  isNew: boolean;
  error?: string;
  onForgot?: () => void;
  onSubmit: () => void;
}) {
  const t = useT();
  const [shown, setShown] = useState(false);
  return (
    <View>
      <View style={styles.labelRow}>
        <Text variant="label">{t("app.auth.password")}</Text>
        {onForgot ? <LinkButton label={t("app.auth.forgot")} onPress={onForgot} /> : null}
      </View>
      <View style={[styles.input, error ? styles.inputError : null]}>
        <TextInput
          value={value}
          onChangeText={onChange}
          secureTextEntry={!shown}
          autoComplete={isNew ? "new-password" : "current-password"}
          textContentType={isNew ? "newPassword" : "password"}
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={128}
          returnKeyType="done"
          onSubmitEditing={onSubmit}
          accessibilityLabel={
            error ? t("app.auth.passwordWithError", { error }) : t("app.auth.password")
          }
          placeholderTextColor={color.ink3}
          maxFontSizeMultiplier={2}
          style={styles.inputText}
        />
        <LinkButton
          label={shown ? t("app.auth.hide") : t("app.auth.show")}
          accessibilityLabel={shown ? t("app.auth.hidePassword") : t("app.auth.showPassword")}
          onPress={() => setShown((v) => !v)}
        />
      </View>
      {error ? (
        <Text variant="bodySm" tone="danger" style={styles.note} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : isNew ? (
        <Text variant="caption" tone="ink3" style={styles.note}>
          {t("app.auth.passwordLengthHint")}
        </Text>
      ) : null}
    </View>
  );
}

/* ---------- Small parts ---------- */

function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  size = "md",
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  size?: "md" | "sm";
}) {
  return (
    <View
      style={[styles.segments, size === "sm" ? styles.segmentsSm : null]}
      accessibilityRole="tablist"
      accessibilityLabel={label}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.value)}
            style={[
              styles.segment,
              size === "sm" ? styles.segmentSm : null,
              on ? styles.segmentOn : null,
            ]}
          >
            <Text variant="label" tone={on ? "ink" : "ink2"} numberOfLines={1}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function LinkButton({
  label,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      hitSlop={12}
      style={styles.linkBtn}
    >
      <Text variant="label" style={styles.linkText}>
        {label}
      </Text>
    </Pressable>
  );
}

function GoogleMark() {
  return (
    <Svg
      width={20}
      height={20}
      viewBox="0 0 24 24"
      accessibilityElementsHidden
      importantForAccessibility="no"
    >
      <Path
        fill="#4285F4"
        d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.7z"
      />
      <Path
        fill="#34A853"
        d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24z"
      />
      <Path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.3a12 12 0 0 0 0 10.8l4-3.1z" />
      <Path
        fill="#EA4335"
        d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9z"
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: color.canvas },
  body: { flexGrow: 1, paddingHorizontal: gutter },
  column: { gap: s(5), alignSelf: "stretch", width: "100%", maxWidth: 440 },
  head: { gap: s(2) },
  inline: { flexDirection: "row", alignItems: "flex-start", gap: s(3) },
  shrink: { flex: 1 },
  label: { marginBottom: 6 },
  labelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 6,
  },
  note: { marginTop: 6 },
  divider: { flexDirection: "row", alignItems: "center", gap: s(3) },
  rule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: color.line },
  segments: {
    flexDirection: "row",
    padding: 4,
    gap: 4,
    borderRadius: radius.sm,
    backgroundColor: color.sunken,
  },
  segmentsSm: { alignSelf: "flex-start" },
  segment: {
    flex: 1,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: s(3),
    borderRadius: radius.sm - 2,
  },
  segmentSm: { flex: 0, minHeight: 36, paddingHorizontal: s(4) },
  segmentOn: { backgroundColor: color.surface, borderWidth: 1, borderColor: color.line },
  input: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 48,
    borderWidth: 1,
    borderColor: color.control,
    borderRadius: radius.sm,
    backgroundColor: color.surface,
    paddingRight: 12,
  },
  inputError: { borderColor: color.danger, borderWidth: 2 },
  inputText: {
    flex: 1,
    minHeight: 46,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    color: color.ink,
  },
  linkBtn: { minHeight: 24, justifyContent: "center" },
  linkText: { color: color.navy },
  agree: { flexDirection: "row", gap: s(3), alignItems: "flex-start", minHeight: 48 },
  box: {
    width: 22,
    height: 22,
    borderRadius: radius.sm,
    borderWidth: 1.5,
    borderColor: color.ink3,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  boxOn: { backgroundColor: color.navy, borderColor: color.navy },
  tick: { color: "#FFFFFF", fontSize: 14, lineHeight: 16 },
  link: { color: color.navy, textDecorationLine: "underline" },
  apple: { height: 48, width: "100%" },
});
