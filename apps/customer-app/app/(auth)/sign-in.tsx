import { useMemo } from "react";
import { useAppT as useT } from "@toumun/i18n/app";
import { router, useLocalSearchParams } from "expo-router";
import { AuthFlow, type AuthAdapter, type AuthMethod } from "../../src/components/auth-flow";
import { useAuth } from "../../src/lib/auth-context";
import { devOtp, sendOtp, verifyOtp } from "../../src/lib/auth-rest";
import { requestPasswordReset, signInWithEmail, signUpWithEmail } from "../../src/lib/email-auth";
import { fetchAuthOptions, signInWithGoogle } from "../../src/lib/google-auth";
import { appleAvailable, signInWithApple } from "../../src/lib/apple-auth";
import { openLegal } from "../../src/lib/legal";
import { tNow } from "../../src/lib/i18n";

const SITE = process.env.EXPO_PUBLIC_SITE_URL ?? "https://neikart.in";

const adapter: AuthAdapter = {
  sendOtp: async (phone) => {
    await sendOtp(phone);
  },
  verifyOtp: async (phone, code, consent) => {
    const r = await verifyOtp(phone, code, consent);
    if (r.consentRequired && !consent) return { consentRequired: true };
    if (!r.status || !r.token) throw new Error(tNow()("app.auth.codeWrong"));
    return r.token;
  },
  devOtp,
  signInWithEmail,
  signUpWithEmail,
  requestPasswordReset,
  fetchAuthOptions,
  signInWithGoogle,
  appleAvailable,
  signInWithApple,
};

/** Sign in or create an account: Google, Apple (iPhone), mobile number (2 steps) or email. */
export default function SignIn() {
  const { next, method, verified, reset } = useLocalSearchParams<{
    next?: string;
    method?: string;
    verified?: string;
    reset?: string;
  }>();
  const t = useT();
  const auth = useAuth();
  const initial: AuthMethod = method === "email" || verified || reset ? "email" : "phone";
  const notice = verified
    ? t("app.auth.emailConfirmed")
    : reset
      ? t("app.auth.passwordChanged")
      : null;
  const onSignedIn = useMemo(
    () => async (token: string) => {
      await auth.signIn(token);
      router.replace(next && next.length > 0 ? (next as never) : "/(tabs)");
    },
    [auth, next],
  );
  return (
    <AuthFlow
      title={t("app.auth.welcome")}
      subtitle={t("app.auth.welcomeSub")}
      adapter={adapter}
      onSignedIn={onSignedIn}
      siteUrl={SITE}
      openLegal={openLegal}
      initialMethod={initial}
      notice={notice}
      topInset={false}
    />
  );
}
