import { API_URL } from "./api-client-factory";
import { appAuthHeaders } from "./client-id";
import { tNow } from "./i18n";

/*
 * Email + password for people who prefer it to phone OTP. The emailed links (confirm address, reset
 * password) open a small NEIKart page with "Open in the app" and "Continue on the website"; the app
 * handles the reset link itself (app/reset-password.tsx).
 */

const AUDIENCE = "customer";

const MESSAGES = {
  INVALID_EMAIL_OR_PASSWORD: "app.auth.wrongEmailPassword",
  EMAIL_NOT_VERIFIED: "app.auth.confirmEmailFirst",
  PASSWORD_TOO_SHORT: "app.auth.passwordTooShort",
  INVALID_EMAIL: "app.auth.invalidEmail",
} as const;

/** Our sentence for a known API error code, in the chosen language. */
function known(code: string | undefined): string | undefined {
  return code && code in MESSAGES ? tNow()(MESSAGES[code as keyof typeof MESSAGES]) : undefined;
}

/** Carries the API's error code so callers can react to it whatever the language (e.g. EMAIL_NOT_VERIFIED). */
export class EmailAuthError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

async function post(path: string, body: Record<string, unknown>): Promise<Response> {
  const res = await fetch(`${API_URL}/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(await appAuthHeaders()) },
    body: JSON.stringify({ ...body, audience: AUDIENCE }),
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
    const t = tNow();
    if (res.status === 429)
      throw new EmailAuthError(json.message || t("app.auth.tooManyTries"), json.code);
    throw new EmailAuthError(known(json.code) || json.message || t("app.error.generic"), json.code);
  }
  return res;
}

/** Returns the bearer token for the new session. */
export async function signInWithEmail(email: string, password: string): Promise<string> {
  const res = await post("/sign-in/email", { email, password, rememberMe: true });
  const token = res.headers.get("set-auth-token");
  if (!token) throw new Error(tNow()("app.auth.signInIncomplete"));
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
  const t = tNow();
  if (res.status === 429) throw new Error(t("app.auth.tooManyTries"));
  const json = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
  if (json.code === "INVALID_TOKEN" || /token/i.test(json.message ?? ""))
    throw new Error(t("app.auth.resetExpired"));
  throw new Error(known(json.code) || json.message || t("app.auth.resetFailed"));
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
