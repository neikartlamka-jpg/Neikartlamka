import { useEffect, useRef, useState, type ReactNode } from "react";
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
import { ts } from "@toumun/i18n/seller";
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
      setSocialError(message(e, ts("seller.auth.passkeyDidntWork")));
      // Gone from the phone or the account: show the other ways in as usual.
      if (!(await hasPasskeyOnDevice())) setPasskeyFirst(false);
    } finally {
      setSocialBusy(null);
    }
  }

  async function onSocial(kind: "google" | "apple") {
    // Always shown (Apple: on iPhone); until the server keys are set it explains instead of failing.
    if (!options[kind]) {
      setSocialError(
        kind === "google"
          ? ts("seller.auth.googleOff")
          : ts("seller.auth.appleOff"),
      );
      return;
    }
    const run = kind === "google" ? adapter.signInWithGoogle : adapter.signInWithApple;
    setSocialBusy(kind);
    setSocialError(null);
    try {
      await settle(await run(), (c) => run(c));
    } catch (e) {
      setSocialError(
        message(
          e,
          kind === "google"
            ? ts("seller.auth.googleDidntFinish")
            : ts("seller.auth.appleDidntFinish"),
        ),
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
              title={ts("seller.auth.createYourNeikartAccount")}
              subtitle={ts("seller.auth.oneMoreStep")}
              openLegal={openLegal}
              submitLabel={ts("seller.auth.agreeAndContinue")}
              onAgree={async (c) => {
                const result = await consentFor(c);
                if (result === null || needsConsent(result))
                  throw new Error(ts("seller.auth.signInDidntFinish"));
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
                  title={passkeySignInLabel()}
                  icon={<Fingerprint size={20} color={color.white} />}
                  onPress={() => void onPasskey()}
                  loading={socialBusy === "passkey"}
                  disabled={socialBusy !== null}
                  full
                />
              ) : null}
              <Button
                title={ts("seller.auth.continueWithGoogle")}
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
                  {ts("seller.auth.or")}
                </Text>
                <View style={styles.rule} />
              </View>
            </View>
            <Segmented
              label={ts("seller.auth.signInWith")}
              options={[
                { value: "phone", label: ts("seller.auth.mobileNumber") },
                { value: "email", label: ts("seller.auth.email") },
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
              {ts("seller.auth.byContinuing")}{" "}
              <Text
                variant="caption"
                style={styles.link}
                accessibilityRole="link"
                onPress={() => openLegal("terms")}
              >
                {ts("seller.auth.terms")}
              </Text>{" "}
              {ts("seller.auth.and")}{" "}
              <Text
                variant="caption"
                style={styles.link}
                accessibilityRole="link"
                onPress={() => openLegal("privacy")}
              >
                {ts("seller.auth.privacy")}
              </Text>
              {ts("seller.auth.confirmNextStep")}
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
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const e164 = normalizeIndianMobile(phone);
    if (!e164) return setError(ts("seller.auth.phoneInvalidApp"));
    setBusy(true);
    setError(null);
    try {
      await adapter.sendOtp(e164);
      onSent(e164);
    } catch (e) {
      setError(message(e, ts("seller.auth.couldntSendCode")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Text variant="caption" tone="ink3">
        {ts("seller.auth.stepOf", { step: 1, total: 2 })}
      </Text>
      <Field
        testID="phone-input"
        label={ts("seller.auth.mobileNumber")}
        prefix="+91"
        help={ts("seller.auth.phoneHelpApp")}
        value={phone}
        onChangeText={(t) => setPhone(t.replace(/\D/g, "").slice(0, 10))}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        maxLength={10}
        error={error}
        returnKeyType="send"
        onSubmitEditing={submit}
      />
      <Button title={ts("seller.auth.sendCode")} onPress={submit} loading={busy} full />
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
      setError(message(e, ts("seller.auth.codeDidntWork")));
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
      setError(message(e, ts("seller.auth.couldntResendCode")));
    }
  }

  return (
    <>
      <View style={styles.head}>
        <Text variant="caption" tone="ink3">
          {ts("seller.auth.stepOf", { step: 2, total: 2 })}
        </Text>
        <Text variant="h1" accessibilityRole="header">
          {ts("seller.auth.enterTheCode")}
        </Text>
        <View style={styles.inline}>
          <Text variant="body" tone="ink2" style={styles.shrink}>
            {ts("seller.auth.codeSentTo", { phone: formatPhone(phone) })}
          </Text>
          <LinkButton
            label={ts("seller.common.edit")}
            accessibilityLabel={ts("seller.auth.editMobileNumber")}
            onPress={onEdit}
          />
        </View>
      </View>
      <View>
        <Text variant="label" style={styles.label}>
          {ts("seller.auth.codeLabel")}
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
      {hint ? <Notice tone="info">{ts("seller.auth.devCodeApp", { code: hint })}</Notice> : null}
      <Button
        title={ts("seller.auth.verify")}
        onPress={() => void verify()}
        loading={busy}
        disabled={code.length !== 6}
        full
      />
      <Button
        title={
          left > 0
            ? ts("seller.auth.resendInApp", { seconds: left })
            : ts("seller.auth.resendCode")
        }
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
    if (mode === "signup" && name.trim().length < 2) next.name = ts("seller.auth.errorName");
    if (!EMAIL_RE.test(e)) next.email = ts("seller.auth.err.invalidEmail");
    if (mode === "signin" && !password) next.password = ts("seller.auth.errorPasswordMissing");
    if (mode === "signup" && password.length < MIN_PASSWORD_LENGTH)
      next.password = ts("seller.auth.errorPasswordShort");
    if (mode === "signup" && !agree) next.agree = ts("seller.auth.errorAgree");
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
      const msg = message(err, ts("seller.common.somethingWentWrongTryAgain"));
      setBusy(false);
      if (/confirm your email/i.test(msg)) onSent({ kind: "verify", email: e });
      else setErrors({ form: msg });
    }
  }

  if (mode === "forgot") {
    return (
      <Animated.View key="forgot" entering={enter} style={styles.column}>
        <View style={styles.head}>
          <Text variant="h3">{ts("seller.auth.resetTitle")}</Text>
          <Text variant="bodySm" tone="ink2">
            {ts("seller.auth.resetSubtitleApp")}
          </Text>
        </View>
        <EmailField
          value={email}
          onChange={setEmail}
          error={errors.email ?? errors.form}
          onSubmit={submit}
        />
        <Button title={ts("seller.auth.sendResetLink")} onPress={submit} loading={busy} full />
        <Button
          title={ts("seller.auth.backToSignIn")}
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
        label={ts("seller.auth.email")}
        size="sm"
        options={[
          { value: "signin", label: ts("seller.auth.signIn") },
          { value: "signup", label: ts("seller.auth.createAccount") },
        ]}
        value={mode}
        onChange={(m) => go(m)}
      />
      <Animated.View key={mode} entering={enter} style={styles.column}>
        {mode === "signup" ? (
          <Field
            label={ts("seller.auth.yourName")}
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
                {ts("seller.auth.agreePrefix")}{" "}
                <Text
                  variant="bodySm"
                  style={styles.link}
                  accessibilityRole="link"
                  onPress={() => openLegal("terms")}
                >
                  {ts("seller.auth.terms")}
                </Text>{" "}
                {ts("seller.auth.agreeAnd")}{" "}
                <Text
                  variant="bodySm"
                  style={styles.link}
                  accessibilityRole="link"
                  onPress={() => openLegal("privacy")}
                >
                  {ts("seller.auth.privacy")}
                </Text>
                {ts("seller.auth.sentenceEnd")}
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
          title={mode === "signin" ? ts("seller.auth.signIn") : ts("seller.auth.createAccount")}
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
  cancelLabel = ts("seller.common.back"),
  submitLabel = ts("seller.common.continue"),
}: {
  title: string;
  subtitle: string;
  openLegal: (doc: LegalDoc) => void;
  onAgree: (c: Consent) => Promise<void>;
  onCancel?: () => void;
  cancelLabel?: string;
  submitLabel?: string;
}) {
  const [agree, setAgree] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!agree) return setError(ts("seller.auth.errorAgree"));
    setBusy(true);
    setError(null);
    try {
      await onAgree({ marketing });
    } catch (e) {
      setError(message(e, ts("seller.common.somethingWentWrongTryAgain")));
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
          label={ts("seller.auth.agreeLabel")}
        >
          {ts("seller.auth.agreePrefix")}{" "}
          <Text
            variant="bodySm"
            style={styles.link}
            accessibilityRole="link"
            onPress={() => openLegal("terms")}
          >
            {ts("seller.auth.terms")}
          </Text>{" "}
          {ts("seller.auth.agreeAnd")}{" "}
          <Text
            variant="bodySm"
            style={styles.link}
            accessibilityRole="link"
            onPress={() => openLegal("privacy")}
          >
            {ts("seller.auth.privacy")}
          </Text>
          {ts("seller.auth.sentenceEnd")}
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
        label={ts("seller.auth.marketingAppLabel")}
      >
        <Text variant="bodySm" tone="ink2">
          {ts("seller.auth.marketingApp")}
        </Text>
      </Checkbox>
      <Button title={submitLabel} onPress={() => void submit()} loading={busy} full />
      {onCancel ? <Button title={cancelLabel} variant="ghost" onPress={onCancel} full /> : null}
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
            title={ts("seller.auth.beforeYouContinue")}
            subtitle={ts("seller.auth.termsUpdated")}
            openLegal={openLegal}
            onAgree={onAgree}
            onCancel={onSignOut}
            cancelLabel={ts("seller.common.signOut")}
          />
        </View>
      </ScrollView>
    </Modal>
  );
}

function CheckInbox({ sent, onBack }: { sent: Sent; onBack: () => void }) {
  return (
    <>
      <View style={styles.head}>
        <Text variant="h1" accessibilityRole="header">
          {ts("seller.auth.checkInbox")}
        </Text>
        <Text variant="body" tone="ink2">
          {sent.kind === "verify"
            ? ts("seller.auth.verifySentApp", { email: sent.email })
            : ts("seller.auth.resetSentApp", { email: sent.email })}
        </Text>
      </View>
      <Text variant="bodySm" tone="ink3">
        {ts("seller.auth.nothingYet")}
      </Text>
      <Button title={ts("seller.auth.backToSignIn")} onPress={onBack} full />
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
  return (
    <Field
      label={ts("seller.auth.email")}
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
  const [shown, setShown] = useState(false);
  return (
    <View>
      <View style={styles.labelRow}>
        <Text variant="label">{ts("seller.auth.password")}</Text>
        {onForgot ? (
          <LinkButton label={ts("seller.auth.forgotPassword")} onPress={onForgot} />
        ) : null}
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
            error ? ts("seller.auth.passwordWithError", { error }) : ts("seller.auth.password")
          }
          placeholderTextColor={color.ink3}
          maxFontSizeMultiplier={2}
          style={styles.inputText}
        />
        <LinkButton
          label={shown ? ts("seller.auth.hide") : ts("seller.auth.show")}
          accessibilityLabel={
            shown ? ts("seller.auth.hidePassword") : ts("seller.auth.showPassword")
          }
          onPress={() => setShown((v) => !v)}
        />
      </View>
      {error ? (
        <Text variant="bodySm" tone="danger" style={styles.note} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : isNew ? (
        <Text variant="caption" tone="ink3" style={styles.note}>
          {ts("seller.auth.passwordHint")}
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
