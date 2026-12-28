import { useMemo } from "react";
import { Linking } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Text, color } from "@toumun/ui-native";
import { AuthFlow, type AuthAdapter, type AuthMethod } from "../../src/components/auth-flow";
import { fetchDevOtp, sendOtp, verifyOtp } from "../../src/lib/api";
import { useAuth } from "../../src/lib/auth-context";
import { requestPasswordReset, signInWithEmail, signUpWithEmail } from "../../src/lib/email-auth";
import { fetchAuthOptions, signInWithGoogle } from "../../src/lib/google-auth";
import { appleAvailable, signInWithApple } from "../../src/lib/apple-auth";
import { openLegal, SITE_URL as SITE } from "../../src/lib/legal";
import { ts } from "@toumun/i18n/seller";

const adapter: AuthAdapter = {
  sendOtp,
  verifyOtp,
  devOtp: fetchDevOtp,
  signInWithEmail,
  signUpWithEmail,
  requestPasswordReset,
  fetchAuthOptions,
  signInWithGoogle,
  appleAvailable,
  signInWithApple,
};

/**
 * Sign in or create an account: Google, Apple (iPhone), mobile number (2 steps) or email. A new account goes on to
 * shop onboarding (app/index.tsx), whichever way it was made.
 */
export default function SignIn() {
  const router = useRouter();
  const { signIn } = useAuth();
  const { method, verified, reset } = useLocalSearchParams<{
    method?: string;
    verified?: string;
    reset?: string;
  }>();
  const initial: AuthMethod = method === "email" || verified || reset ? "email" : "phone";
  const notice = verified
    ? ts("seller.auth.emailConfirmedApp")
    : reset
      ? ts("seller.auth.passwordChangedApp")
      : null;
  const onSignedIn = useMemo(
    () => async (token: string) => {
      await signIn(token);
      router.replace("/");
    },
    [signIn, router],
  );
  return (
    <AuthFlow
      title={ts("seller.auth.signInTitle")}
      subtitle={ts("seller.auth.signInSubtitle")}
      adapter={adapter}
      onSignedIn={onSignedIn}
      siteUrl={SITE}
      openLegal={openLegal}
      initialMethod={initial}
      notice={notice}
      footer={
        <Text variant="caption" tone="ink3">
          {ts("seller.auth.shoppingOnNeikart")}{" "}
          <Text
            variant="caption"
            style={{ color: color.navy, textDecorationLine: "underline" }}
            onPress={() => void Linking.openURL(SITE)}
          >
            {ts("seller.auth.useCustomerApp")}
          </Text>
          {ts("seller.auth.sentenceEnd")}
        </Text>
      }
    />
  );
}
