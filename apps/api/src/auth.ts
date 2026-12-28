import { createAuth } from "@toumun/auth/server";
import { db } from "./db";
import { allowedOrigins, env, isProd, passkeyConfig, staffPasskeyConfig } from "./env";
import { msg91OtpEnabled, sendEmail, sendOtpSms } from "./lib/notify";
import { recordSignUpConsent } from "./modules/account/consent";
import { recordAuthEvent } from "./lib/auth-stats";
import { noteSignIn } from "./lib/new-device";

const appleAudience = (env.APPLE_BUNDLE_IDS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export const auth = createAuth({
  db,
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.API_URL,
  // The API itself is trusted as a callback target: the phone apps' Google sign-in and email links come back to /auth/mobile/*.
  trustedOrigins: [...allowedOrigins, env.API_URL],
  production: isProd,
  cookieDomain: env.COOKIE_DOMAIN,
  // Verify-email and reset-password links go out through the same mailer as order emails (Mailpit in dev).
  sendEmail,
  google:
    env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }
      : undefined,
  // Sign-in codes go out by MSG91 once MSG91_AUTH_KEY and MSG91_OTP_TEMPLATE_ID are set; until then development prints them.
  sendSms: msg91OtpEnabled ? sendOtpSms : undefined,
  passkey: passkeyConfig,
  passwordBreachCheck: env.PASSWORD_BREACH_CHECK === "hibp",
  // The admin panel's passkey second step: its own relying party (the admin site's host).
  staffPasskey: staffPasskeyConfig,
  // Sign in with Apple in the iOS apps once APPLE_BUNDLE_IDS is set (identity-token sign-in; no web redirect flow yet).
  apple: appleAudience.length
    ? { clientId: env.APPLE_CLIENT_ID || appleAudience[0]!, clientSecret: env.APPLE_CLIENT_SECRET ?? "", audience: appleAudience }
    : undefined,
  onSocialSignUp: (userId, info) => recordSignUpConsent(db, userId, info).then(() => undefined),
  // "OTPs sent / sign-ins by method" on the admin dashboard (phase1plan.md 9.13).
  onAuthEvent: (e) => recordAuthEvent(db, e),
  // New-device alerts for shop and NEIKart staff (lib/new-device.ts), after the sign-in answer, never blocking it.
  onSessionCreated: (s) => {
    void noteSignIn(db, s).catch((e: unknown) =>
      console.error("[new-device] check failed:", e instanceof Error ? e.message : e),
    );
  },
});

export const googleEnabled = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
export const appleEnabled = appleAudience.length > 0;
