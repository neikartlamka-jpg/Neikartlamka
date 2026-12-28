import { en, formatMessage, type MessageKey, type Translate, type Values } from "@toumun/i18n";
import { API_URL, errorMessage } from "./client-api";

/**
 * An auth error we worded ourselves: `message` is the English (for callers that show `errorMessage(err)`),
 * `key`/`values` let a page show it in the visitor's language with `authErrorText(err, t)`.
 */
export class AuthError extends Error {
  constructor(
    readonly key: MessageKey,
    readonly values?: Values,
  ) {
    super(formatMessage(en[key], values));
  }
}

/**
 * The words to show for an error from these calls or the API, in the visitor's language. The API's own
 * messages stay as the API wrote them.
 */
export function authErrorText(err: unknown, t: Translate): string {
  if (err instanceof AuthError) return t(err.key, err.values);
  const english = errorMessage(err);
  if (english === errorMessage(null)) return t("web.auth.error.generic");
  if (english === errorMessage(new TypeError())) return t("web.auth.error.offline");
  return english;
}

/** "Too many tries. Try again in 45 seconds." using Retry-After when the API sends it. */
function tooMany(res: Response): AuthError {
  const secs = Number(res.headers.get("retry-after") ?? res.headers.get("x-retry-after") ?? NaN);
  if (Number.isFinite(secs) && secs > 3 * 60 * 60)
    return new AuthError("web.auth.error.tooManyToday");
  if (Number.isFinite(secs) && secs > 0) {
    return secs >= 90
      ? new AuthError("web.auth.error.tooManyMinutes", { count: Math.ceil(secs / 60) })
      : new AuthError("web.auth.error.tooManySeconds", { count: Math.ceil(secs) });
  }
  return new AuthError("web.auth.error.tooMany");
}

/** Thin client for Better Auth's endpoints. Errors come back as one readable sentence. */
async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_URL}/api/auth${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as T & { message?: string; code?: string };
  if (!res.ok) {
    if (res.status === 429) throw tooMany(res);
    const msg = json.message ?? "";
    if (/invalid otp|invalid code/i.test(msg)) throw new AuthError("web.auth.error.codeWrong");
    if (/expired/i.test(msg)) throw new AuthError("web.auth.error.codeExpired");
    if (/too many attempts/i.test(msg)) throw new AuthError("web.auth.error.tooManyCodes");
    if (msg) throw new Error(msg);
    throw new AuthError("web.auth.error.couldntSignIn");
  }
  return json;
}

/** Sends a sign-in code. `turnstileToken` comes from the invisible check (useTurnstile) when it's switched on. */
export const sendOtp = (phoneNumber: string, turnstileToken?: string) =>
  post<{ message: string }>("/phone-number/send-otp", {
    phoneNumber,
    ...(turnstileToken ? { turnstileToken } : {}),
  });

export type VerifyResult =
  | { consentRequired: true; user: null }
  | { consentRequired: false; user: { id: string; name: string } };

/**
 * Checks the code. A number with no account yet answers `consentRequired` (nothing is created, the code stays
 * valid): show the consent step, then call again with `acceptTerms: true` and the same code.
 */
export async function verifyOtp(
  phoneNumber: string,
  code: string,
  opts: { acceptTerms?: boolean; marketing?: boolean } = {},
): Promise<VerifyResult> {
  const r = await post<{
    status: boolean;
    consentRequired?: boolean;
    user?: { id: string; name: string };
  }>("/phone-number/verify", {
    phoneNumber,
    code,
    disableSession: false,
    ...(opts.acceptTerms
      ? { acceptTerms: true, marketing: Boolean(opts.marketing), channel: "web" }
      : {}),
  });
  if (r.consentRequired || !r.user) return { consentRequired: true, user: null };
  return { consentRequired: false, user: r.user };
}

/**
 * The sign-in page's answer when Google has no NEIKart account for that address yet: Better Auth appends
 * error=signup_disabled to the error URL, and /account shows the consent step before creating one.
 */
export const GOOGLE_NEW_ACCOUNT = "signup_disabled";

/**
 * "Continue with Google". New accounts are only created after the consent step: pass `consent` then.
 * `returnTo` is where to land afterwards (a path on this site).
 */
export async function googleSignIn(
  returnTo: string,
  opts: { consent?: boolean; marketing?: boolean } = {},
) {
  const origin = window.location.origin;
  const callbackURL = new URL(returnTo, origin).toString();
  const errorCallbackURL = `${origin}/account?provider=google&next=${encodeURIComponent(returnTo)}`;
  const r = await post<{ url?: string }>("/sign-in/social", {
    provider: "google",
    callbackURL,
    errorCallbackURL,
    ...(opts.consent
      ? {
          requestSignUp: true,
          additionalData: { consent: "web", marketing: Boolean(opts.marketing) },
        }
      : {}),
  });
  if (r.url) window.location.assign(r.url);
}

/** Adds Google to the signed-in account (Account settings). */
export async function linkGoogle(returnTo: string) {
  const origin = window.location.origin;
  const r = await post<{ url?: string }>("/link-social", {
    provider: "google",
    callbackURL: new URL(returnTo, origin).toString(),
    errorCallbackURL: `${origin}${returnTo}${returnTo.includes("?") ? "&" : "?"}linkError=1`,
  });
  if (r.url) window.location.assign(r.url);
}

export const signOut = () => post<{ success: boolean }>("/sign-out", {});

/** Development only: the API exposes the last code it "sent", since no SMS goes out locally. */
export async function devOtp(phoneNumber: string): Promise<string | null> {
  if (process.env.NODE_ENV === "production") return null;
  try {
    const r = await fetch(`${API_URL}/dev/otp?phone=${encodeURIComponent(phoneNumber)}`);
    return ((await r.json()) as { code: string | null }).code;
  } catch {
    return null;
  }
}

/* Email + password (the alternative to phone OTP). Errors are mapped to plain sentences. */
const EMAIL_ERRORS: Record<string, MessageKey> = {
  INVALID_EMAIL_OR_PASSWORD: "web.auth.error.wrongEmailPassword",
  EMAIL_NOT_VERIFIED: "web.auth.error.confirmEmailFirst",
  PASSWORD_TOO_SHORT: "web.auth.error.passwordTooShort",
  PASSWORD_TOO_LONG: "web.auth.error.passwordTooLong",
  INVALID_TOKEN: "web.auth.error.linkExpired",
  INVALID_EMAIL: "web.auth.error.invalidEmail",
};

async function postEmail<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_URL}/api/auth${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as T & { message?: string; code?: string };
  if (!res.ok) {
    if (res.status === 429) throw tooMany(res);
    const key = json.code ? EMAIL_ERRORS[json.code] : undefined;
    if (key) throw new AuthError(key);
    if (json.message) throw new Error(json.message);
    throw new AuthError("web.auth.error.generic");
  }
  return json;
}

export const signUpEmail = (input: {
  name: string;
  email: string;
  password: string;
  callbackURL: string;
  turnstileToken?: string;
}) =>
  postEmail<{ user: { id: string } }>("/sign-up/email", {
    ...input,
    acceptTerms: true,
    channel: "web",
  });
export const signInEmail = (email: string, password: string) =>
  postEmail<{ user: { id: string; name: string } }>("/sign-in/email", {
    email,
    password,
    rememberMe: true,
  });
export const requestPasswordReset = (email: string, redirectTo: string) =>
  postEmail<{ status: boolean }>("/request-password-reset", { email, redirectTo });
export const resetPassword = (token: string, newPassword: string) =>
  postEmail<{ status: boolean }>("/reset-password", { token, newPassword });
export const resendVerification = (email: string, callbackURL: string) =>
  postEmail<{ status: boolean }>("/send-verification-email", { email, callbackURL });
