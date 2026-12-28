import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getOAuthState } from "better-auth/api";
import { MIN_PASSWORD_LENGTH, passwordProblem, seenInBreaches } from "./password-policy";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { admin, bearer, phoneNumber, twoFactor } from "better-auth/plugins";
import { adminAc, userAc } from "better-auth/plugins/admin/access";
import type { Database as Db } from "@toumun/db";
import { eq } from "drizzle-orm";
import { authAccounts, passkeys, sessions, twoFactors, users, verifications } from "@toumun/db/schema";
import { normalizeIndianMobile } from "@toumun/utils/phone";
import { isStaff } from "./permissions";
import { staffPasskeySecondStep, type StaffPasskeyRp } from "./staff-passkey";

/** Routes where someone chooses a password (password-policy.ts). */
const PASSWORD_PATHS = new Set(["/sign-up/email", "/reset-password", "/change-password", "/set-password"]);

export interface AuthConfig {
  db: Db;
  secret: string;
  /** Public URL of the API (where /api/auth lives). */
  baseURL: string;
  trustedOrigins: string[];
  production: boolean;
  google?: { clientId: string; clientSecret: string };
  /**
   * Sign in with Apple. `audience` lists the iOS app bundle ids whose identity tokens are accepted (native sign-in);
   * clientId/clientSecret are the Services ID and its JWT, only needed for a web redirect flow.
   */
  apple?: { clientId: string; clientSecret: string; audience: string[] };
  /**
   * Google/Apple never create an account on their own (`disableImplicitSignUp`): the sign-in screens show the
   * consent step first and then ask again with `requestSignUp: true` and `additionalData: {consent: "web"|"app",
   * marketing}`. Called once the new account exists, to record that consent (phase1plan.md 9.9).
   */
  onSocialSignUp?: (
    userId: string,
    info: { channel: "web" | "app"; marketing: boolean; ip: string | null },
  ) => Promise<void>;
  /** Sends the OTP by SMS. Without it (development) the code is only logged and kept for the dev helper. */
  sendSms?: (phoneE164: string, code: string) => Promise<void>;
  /** Parent domain for cookies shared by the shop, seller and admin sites in production (e.g. "toumunbazaar.in"). */
  cookieDomain?: string;
  /** Sends account emails (verify address, reset password). Without it (development) the link is only logged. */
  sendEmail?: (to: string, subject: string, text: string) => Promise<void>;
  /** Also check new passwords against Have I Been Pwned (k-anonymity range API). Off by default. */
  passwordBreachCheck?: boolean;
  /** WebAuthn relying party for passkeys: rpID is the registrable domain the sites share ("localhost" in dev). */
  passkey: { rpID: string; origins: string[] };
  /**
   * Staff passkeys, the admin panel's second step after the password (staff-passkey.ts): the admin site's own relying
   * party (its host) and origin. Separate from `passkey`, which is the shop and seller sites' passkey sign-in.
   */
  staffPasskey: StaffPasskeyRp;
  /**
   * Counts for the admin dashboard's "OTPs sent / sign-ins by method" (phase1plan.md 9.13). Called after an SMS
   * code is handed to the sender and after a session is created. Must not throw (fire and forget).
   */
  /**
   * After every new session: the device it came from (`x-tb-device`, set by the API from the app install id or the
   * website's device cookie) and its user agent, for new-device alerts. Must not throw.
   */
  onSessionCreated?: (s: { userId: string; device: string | null; userAgent: string | null }) => void;
  onAuthEvent?: (e: { event: "otp_sent" | "sign_in"; method: string; userId?: string }) => void;
}

/** How a new session was made, from the Better Auth route that made it. */
export function signInMethod(ctx: unknown): string {
  const c = ctx as { path?: string; body?: { provider?: unknown } } | null | undefined;
  const path = c?.path ?? "";
  if (path === "/phone-number/verify") return "phone_otp";
  if (path === "/sign-in/email" || path === "/sign-up/email" || path === "/verify-email") return "email";
  if (path.startsWith("/passkey/")) return "passkey";
  if (path.startsWith("/callback/")) return path.split("/")[2] || "other";
  if (path === "/sign-in/social" && typeof c?.body?.provider === "string") return c.body.provider;
  return "other";
}


const DAY = 60 * 60 * 24;
/** Session length (phase1plan.md "Long sessions"): apps slide at 60 days, websites at 30. Admin limits are in the API. */
export const SESSION_DAYS = { app: 60, web: 30 } as const;

interface HookCtx {
  headers?: Headers;
  request?: Request;
}
const headersOf = (ctx: unknown): Headers | undefined => {
  const c = ctx as HookCtx | null | undefined;
  return c?.headers ?? c?.request?.headers;
};
/** The phone apps send their session as a bearer token, and mark their sign-in calls with x-toumun-client: app. */
export function isAppRequest(ctx: unknown): boolean {
  const h = headersOf(ctx);
  if (!h) return false;
  return /^bearer\s/i.test(h.get("authorization") ?? "") || h.get("x-toumun-client") === "app";
}
const expiryFor = (ctx: unknown) =>
  new Date(Date.now() + (isAppRequest(ctx) ? SESSION_DAYS.app : SESSION_DAYS.web) * DAY * 1000);
const ipOf = (ctx: unknown): string | null => {
  const h = headersOf(ctx);
  return h?.get("x-tb-client-ip") ?? null;
};

/** Development/test only: last account email link per address (verify or reset). Never populated in production. */
export const devEmailOutbox = new Map<
  string,
  { kind: "verify" | "reset"; url: string; at: number }
>();

/** Development only: last OTP per phone, so the sign-in page can show it. Never populated in production. */
export const devOtpOutbox = new Map<string, { code: string; at: number }>();

/** Every app role must be declared for the admin plugin; only admins get its user-management powers. */
const AUTH_ROLES = {
  customer: userAc,
  seller: userAc,
  rider: userAc,
  support: userAc,
  finance: userAc,
  catalog: userAc,
  admin: adminAc,
  superadmin: adminAc,
};

export function createAuth(cfg: AuthConfig) {
  return betterAuth({
    appName: "NEIKart",
    secret: cfg.secret,
    baseURL: cfg.baseURL,
    basePath: "/api/auth",
    trustedOrigins: cfg.trustedOrigins,
    database: drizzleAdapter(cfg.db, {
      provider: "pg",
      schema: {
        user: users,
        session: sessions,
        account: authAccounts,
        verification: verifications,
        passkey: passkeys,
        twoFactor: twoFactors,
      },
    }),
    advanced: {
      // Postgres generates uuidv7 ids.
      database: { generateId: false },
      useSecureCookies: cfg.production,
      // The API sets this header from the connection / trusted proxy (apps/api/src/lib/client-ip.ts authHeaders) and
      // drops any copy the client sent; X-Forwarded-For (the default) can be faked by anyone reaching the API.
      ipAddress: { ipAddressHeaders: ["x-tb-client-ip"] },
      cookiePrefix: "tb",
      ...(cfg.cookieDomain
        ? { crossSubDomainCookies: { enabled: true, domain: cfg.cookieDomain } }
        : {}),
    },
    session: {
      // Websites slide by 30 days. App sessions are given 60 by the session hooks below; Better Auth refreshes a
      // session once it is within (expiresIn - updateAge) of its end, so an app session is extended after ~29 days.
      expiresIn: DAY * SESSION_DAYS.web,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: true, maxAge: 5 * 60 },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 60,
      customRules: {
        "/phone-number/send-otp": { window: 60, max: 3 },
        "/phone-number/verify": { window: 60, max: 10 },
        "/sign-in/email": { window: 60, max: 5 },
        "/sign-up/email": { window: 60, max: 3 },
        "/request-password-reset": { window: 60, max: 3 },
        "/reset-password": { window: 60, max: 5 },
        "/send-verification-email": { window: 60, max: 3 },
      },
    },
    user: {
      additionalFields: {
        locale: { type: "string", required: false, defaultValue: "en", input: false },
        codBlocked: { type: "boolean", required: false, defaultValue: false, input: false },
      },
    },
    // Customers and shop owners may register with email + password (phone OTP stays the main way in).
    // The address must be verified before the first sign-in. Sign-up never grants a role: the admin
    // plugin's `role` field is not accepted as input and a hook below pins it to "customer". The API
    // also refuses the public email routes for staff accounts (apps/api/src/modules/account/email-auth.ts);
    // the admin panel signs in through the API's own /admin/auth/sign-in (admin role check, lockout).
    emailAndPassword: {
      enabled: true,
      disableSignUp: false,
      requireEmailVerification: true,
      // Length here; known and guessable passwords are refused by the `hooks.before` check below.
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: 128,
      autoSignIn: false,
      // Single use (Better Auth deletes the token when it is used), 30 minutes, and every session is signed out.
      resetPasswordTokenExpiresIn: 30 * 60,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await deliver(cfg, user.email, "reset", url, "Reset your NEIKart password", [
          `Hi${user.name ? ` ${user.name}` : ""},`,
          "",
          "Someone (hopefully you) asked to reset the password for your NEIKart account.",
          `Open this link within 30 minutes to choose a new password:\n${url}`,
          "",
          "If you didn't ask for this, ignore this email. Your password stays the same.",
        ]);
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      expiresIn: 60 * 60 * 24,
      sendVerificationEmail: async ({ user, url }) => {
        await deliver(cfg, user.email, "verify", url, "Confirm your email for NEIKart", [
          `Hi${user.name ? ` ${user.name}` : ""},`,
          "",
          "Welcome to NEIKart. Please confirm this email address to finish creating your account:",
          url,
          "",
          "The link works for 24 hours. If you didn't sign up, ignore this email.",
        ]);
      },
    },
    databaseHooks: {
      user: {
        create: {
          // Public sign-up can never create staff: whatever arrives, the new account is a customer.
          before: async (user, ctx) => {
            if (ctx?.path === "/sign-up/email") return { data: { ...user, role: "customer" } };
            return { data: user };
          },
          // Google/Apple sign-up only happens after the consent step: record it now that the account exists.
          after: async (user, ctx) => {
            if (!cfg.onSocialSignUp || !ctx) return;
            if (!ctx.path.startsWith("/callback/") && ctx.path !== "/sign-in/social") return;
            const fromBody = (ctx.body as { additionalData?: Record<string, unknown> } | undefined)
              ?.additionalData;
            const state = fromBody ? null : await getOAuthState().catch(() => null);
            const data = (fromBody ?? state) as { consent?: unknown; marketing?: unknown } | null;
            if (data?.consent !== "web" && data?.consent !== "app") return;
            await cfg.onSocialSignUp(user.id, {
              channel: data.consent,
              marketing: data.marketing === true,
              ip: ipOf(ctx),
            });
          },
        },
      },
      session: {
        create: {
          // Passkeys are for customers and shop owners; staff sign in through /admin/auth/sign-in only.
          before: async (session, ctx) => {
            const sized = { ...session, expiresAt: expiryFor(ctx) };
            if (!ctx?.path.startsWith("/passkey/")) return { data: sized };
            const [u] = await cfg.db
              .select({ role: users.role })
              .from(users)
              .where(eq(users.id, session.userId))
              .limit(1);
            // Every staff role (support, finance, catalog, admin, superadmin), not only admins.
            if (isStaff(u?.role)) return false;
            return { data: sized };
          },
          after: async (session, ctx) => {
            cfg.onAuthEvent?.({ event: "sign_in", method: signInMethod(ctx), userId: session.userId });
            cfg.onSessionCreated?.({
              userId: session.userId,
              device: ctx?.headers?.get("x-tb-device") ?? null,
              userAgent: session.userAgent ?? null,
            });
          },
        },
        update: {
          // Sliding refresh: Better Auth extends by 30 days; app sessions by 60.
          before: async (session, ctx) => {
            if (!session.expiresAt) return { data: session };
            return { data: { ...session, expiresAt: expiryFor(ctx) } };
          },
        },
      },
    },
    // A Google/Apple sign-in joins an existing account only when Google/Apple say the email is verified AND the
    // account's own email was verified here (requireLocalEmailVerified), so nobody can pre-register someone's email
    // and wait for them to sign in with Google. Accounts are then found by the provider's `sub` (accounts.account_id).
    account: {
      accountLinking: { enabled: true, trustedProviders: [], requireLocalEmailVerified: true },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (!PASSWORD_PATHS.has(ctx.path)) return;
        const body = (ctx.body ?? {}) as Record<string, unknown>;
        const password = typeof body.newPassword === "string" ? body.newPassword : body.password;
        if (typeof password !== "string") return;
        const problem = passwordProblem(password, {
          email: typeof body.email === "string" ? body.email : ctx.context.session?.user.email,
          name: typeof body.name === "string" ? body.name : ctx.context.session?.user.name,
        });
        const breached = !problem && cfg.passwordBreachCheck && (await seenInBreaches(password));
        if (problem || breached)
          throw new APIError("BAD_REQUEST", {
            code: "PASSWORD_REJECTED",
            message:
              problem ??
              "This password has appeared in a data breach elsewhere. Please choose a different one.",
          });
      }),
    },
    socialProviders: {
      ...(cfg.google
        ? {
            google: {
              clientId: cfg.google.clientId,
              clientSecret: cfg.google.clientSecret,
              prompt: "select_account" as const,
              disableImplicitSignUp: true,
            },
          }
        : {}),
      ...(cfg.apple
        ? {
            apple: {
              clientId: cfg.apple.clientId,
              clientSecret: cfg.apple.clientSecret,
              audience: cfg.apple.audience,
              disableImplicitSignUp: true,
            },
          }
        : {}),
    },
    plugins: [
      // Known limitation (checked against better-auth 1.7.30): the phone-number plugin stores the code in plain
      // text in `verifications.value` ("<code>:<attempts>") and has no hashed-storage option (unlike emailOTP's
      // storeOTP: "hashed"). A database hook can't hash it either: the plugin compares the stored value with the
      // typed code and re-sends the stored code on resend. Exposure is limited by the 5-minute life, 5 attempts,
      // single use and the database being private. Revisit when the plugin gains hashed storage.
      phoneNumber({
        otpLength: 6,
        expiresIn: 300,
        allowedAttempts: 5,
        phoneNumberValidator: (p) => normalizeIndianMobile(p) === p,
        sendOTP: async ({ phoneNumber: phone, code }) => {
          // Development keeps the last code for the /dev/otp helper even when a real SMS goes out.
          if (!cfg.production) devOtpOutbox.set(phone, { code, at: Date.now() });
          if (cfg.sendSms) {
            await cfg.sendSms(phone, code);
            cfg.onAuthEvent?.({ event: "otp_sent", method: "phone_otp" });
            return;
          }
          if (cfg.production) throw new Error("SMS provider is not configured");
          console.info(`[dev] OTP for ${phone}: ${code}`);
          cfg.onAuthEvent?.({ event: "otp_sent", method: "phone_otp" });
        },
        signUpOnVerification: {
          getTempEmail: (phone) => `${phone.replace(/\D/g, "")}@phone.toumunbazaar.invalid`,
          getTempName: () => "",
        },
      }),
      // Phone apps have no cookie jar: they send the session token as "Authorization: Bearer".
      bearer(),
      admin({ roles: AUTH_ROLES, defaultRole: "customer", adminRoles: ["admin", "superadmin"] }),
      // Staff second step (phase2plan.md exit criteria): an authenticator app (TOTP) after the password, with one-time
      // backup codes. Only staff can turn it on: the public /api/auth/two-factor/* routes are closed in the API
      // (apps/api/src/app.ts); the admin panel goes through /admin/auth/mfa/* (apps/api/src/modules/admin/mfa.ts).
      // Customers and shop owners never have twoFactorEnabled, so their sign-in is unchanged.
      twoFactor({
        issuer: "NEIKart admin",
        totpOptions: { digits: 6, period: 30 },
        backupCodeOptions: { amount: 10, length: 10, storeBackupCodes: "encrypted" },
        // The code step after the password must be finished within 10 minutes.
        twoFactorCookieMaxAge: 600,
        // 10 wrong codes lock the second step for 15 minutes.
        accountLockout: { enabled: true, maxFailedAttempts: 10, durationSeconds: 900 },
      }),
      // "Sign in faster next time with your fingerprint" (phase1plan.md). Registering needs a fresh session.
      passkey({
        rpID: cfg.passkey.rpID,
        rpName: "NEIKart",
        origin: cfg.passkey.origins,
        authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
      }),
      // Staff: a passkey as the second step after the password (never instead of it). Endpoints under /two-factor/*,
      // closed to the public like the rest; the admin panel calls them through /admin/auth/mfa/passkey/*.
      staffPasskeySecondStep({ db: cfg.db, rp: cfg.staffPasskey }),
    ],
  });
}

async function deliver(
  cfg: AuthConfig,
  to: string,
  kind: "verify" | "reset",
  url: string,
  subject: string,
  lines: string[],
) {
  if (!cfg.production) devEmailOutbox.set(to.toLowerCase(), { kind, url, at: Date.now() });
  if (cfg.sendEmail) {
    await cfg.sendEmail(to, subject, `${lines.join("\n")}\n\nNEIKart, Churachandpur`);
    return;
  }
  if (cfg.production) throw new Error("Email sender is not configured");
  console.info(`[dev] ${kind} link for ${to}: ${url}`);
}

export type Auth = ReturnType<typeof createAuth>;
export type AuthSession = NonNullable<Awaited<ReturnType<Auth["api"]["getSession"]>>>;
