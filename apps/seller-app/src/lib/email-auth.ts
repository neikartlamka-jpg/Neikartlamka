import { API_URL } from "./api";
import { appAuthHeaders } from "./client-id";
import { ts } from "@toumun/i18n/seller";

/*
 * Email + password for people who prefer it to phone OTP. The emailed links (confirm address, reset
 * password) open a small NEIKart page with "Open in the app" and "Continue on the website"; the app
 * handles the reset link itself (app/reset-password.tsx).
 */

const AUDIENCE = "seller";

const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: ts("seller.auth.err.invalidEmailOrPassword"),
  EMAIL_NOT_VERIFIED: ts("seller.auth.err.emailNotVerified"),
  PASSWORD_TOO_SHORT: ts("seller.auth.err.passwordTooShort"),
  INVALID_EMAIL: ts("seller.auth.err.invalidEmail"),
};

async function post(path: string, body: Record<string, unknown>): Promise<Response> {
  const res = await fetch(`${API_URL}/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(await appAuthHeaders()) },
    body: JSON.stringify({ ...body, audience: AUDIENCE }),
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
    if (res.status === 429)
      throw new Error(json.message || ts("seller.auth.tooManyMinute"));
    throw new Error(
      (json.code && MESSAGES[json.code]) ||
        json.message ||
        ts("seller.common.somethingWentWrongTryAgain"),
    );
  }
  return res;
}

/** Returns the bearer token for the new session. */
export async function signInWithEmail(email: string, password: string): Promise<string> {
  const res = await post("/sign-in/email", { email, password, rememberMe: true });
  const token = res.headers.get("set-auth-token");
  if (!token) throw new Error(ts("seller.auth.signInDidntComplete"));
  return token;
}

export async function signUpWithEmail(input: {
  name: string;
  email: string;
  password: string;
}): Promise<void> {
  await post("/sign-up/email", { ...input, acceptTerms: true, channel: "app" });
}

export async function requestPasswordReset(email: string): Promise<void> {
  await post("/request-password-reset", { email });
}

/** Sets a new password with the token from the emailed reset link. */
export async function resetPassword(token: string, newPassword: string): Promise<void> {
  const res = await fetch(`${API_URL}/api/auth/reset-password`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token, newPassword }),
  });
  if (res.ok) return;
  if (res.status === 429) throw new Error(ts("seller.auth.tooManyMinute"));
  const json = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
  if (json.code === "INVALID_TOKEN" || /token/i.test(json.message ?? ""))
    throw new Error(ts("seller.auth.err.resetLinkExpired"));
  throw new Error(
    (json.code && MESSAGES[json.code]) ||
      json.message ||
      ts("seller.auth.couldntChangePassword"),
  );
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
