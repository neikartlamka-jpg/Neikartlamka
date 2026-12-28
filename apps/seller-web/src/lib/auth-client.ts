import { API_URL } from "./client-api";
import { ts } from "@toumun/i18n/seller";

/** "Please wait 45 seconds" from a 429's Retry-After (Better Auth sends X-Retry-After), or a minute. */
function tooMany(res: Response): Error {
  const raw = Number(res.headers.get("x-retry-after") ?? res.headers.get("retry-after"));
  const s = Number.isFinite(raw) && raw > 0 ? Math.ceil(raw) : 60;
  const wait =
    s >= 90
      ? ts("seller.auth.waitMinutes", { count: Math.ceil(s / 60) })
      : s > 60
        ? ts("seller.auth.waitMinuteOrTwo")
        : ts("seller.auth.waitSeconds", { count: s });
  return new Error(ts("seller.auth.tooMany", { wait }));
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
    if (/invalid otp|invalid code/i.test(msg))
      throw new Error(ts("seller.auth.otpWrong"));
    if (/expired/i.test(msg)) throw new Error(ts("seller.auth.otpExpired"));
    if (/too many attempts/i.test(msg)) throw new Error(ts("seller.auth.otpTooManyWrong"));
    throw new Error(msg || ts("seller.auth.couldntSignIn"));
  }
  return json;
}

/** `turnstileToken`: from the invisible Turnstile check (undefined while it's switched off). */
export const sendOtp = (phoneNumber: string, turnstileToken?: string) =>
  post<{ message: string }>("/phone-number/send-otp", { phoneNumber, turnstileToken });

export type VerifyResult =
  | { status: true; consentRequired?: undefined; user: { id: string; name: string } }
  | { status: false; consentRequired: true; user?: undefined };

/**
 * A number with no account yet answers `consentRequired` (nothing is created). Send the same code again with
 * `consent` once the person has agreed to the terms; the API records the consent with the new account.
 */
export const verifyOtp = (phoneNumber: string, code: string, consent?: { marketing: boolean }) =>
  post<VerifyResult>("/phone-number/verify", {
    phoneNumber,
    code,
    disableSession: false,
    ...(consent ? { acceptTerms: true, marketing: consent.marketing, channel: "web" } : {}),
  });

/**
 * Google never creates an account on its own: a new Google address comes back to
 * /signin?via=google&error=signup_disabled, the page asks for consent and calls this again with `consent`.
 */
export async function googleSignIn(returnTo: string, consent?: { marketing: boolean }) {
  const callbackURL = new URL(returnTo, window.location.origin).toString();
  const back = new URL("/signin", window.location.origin);
  back.searchParams.set("via", "google");
  const target = new URL(returnTo, window.location.origin);
  if (target.pathname !== "/" || target.search)
    back.searchParams.set("next", target.pathname + target.search);
  const r = await post<{ url?: string }>("/sign-in/social", {
    provider: "google",
    callbackURL,
    errorCallbackURL: back.toString(),
    ...(consent
      ? { requestSignUp: true, additionalData: { consent: "web", marketing: consent.marketing } }
      : {}),
  });
  if (r.url) window.location.assign(r.url);
}

/** Adds Google to the signed-in account (Account → Sign-in & security). */
export async function linkGoogle(returnTo: string) {
  const callbackURL = new URL(returnTo, window.location.origin).toString();
  const r = await post<{ url?: string }>("/link-social", {
    provider: "google",
    callbackURL,
    errorCallbackURL: `${callbackURL}${callbackURL.includes("?") ? "&" : "?"}link=failed`,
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
const EMAIL_ERRORS: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: ts("seller.auth.err.invalidEmailOrPassword"),
  EMAIL_NOT_VERIFIED: ts("seller.auth.err.emailNotVerified"),
  PASSWORD_TOO_SHORT: ts("seller.auth.err.passwordTooShort"),
  PASSWORD_TOO_LONG: ts("seller.auth.err.passwordTooLong"),
  INVALID_TOKEN: ts("seller.auth.err.invalidToken"),
  INVALID_EMAIL: ts("seller.auth.err.invalidEmail"),
  TURNSTILE_FAILED: ts("seller.auth.err.turnstileFailed"),
  USER_ALREADY_EXISTS: ts("seller.auth.err.userExists"),
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: ts("seller.auth.err.userExists"),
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
    throw new Error(
      (json.code && EMAIL_ERRORS[json.code]) ||
        json.message ||
        ts("seller.common.somethingWentWrongTryAgain"),
    );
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
