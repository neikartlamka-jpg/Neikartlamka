import { createApiClient, type ApiClient } from "@toumun/api-client";
import { renditionFor } from "@toumun/i18n";
import { appAuthHeaders } from "./client-id";
import { prefs } from "./prefs";
import { ts } from "@toumun/i18n/seller";

export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://10.0.2.2:4000";

export function createClient(token: string | null): ApiClient {
  return createApiClient({
    baseUrl: API_URL,
    credentials: "omit",
    headers: () => {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      return headers;
    },
  });
}

/**
 * Media URL for a stored image key, matching apps/api/src/lib/media.ts's `<key>/<width>.<format>` shape.
 * With data saver on it asks for a smaller rendition (at most 400 px).
 */
export function mediaUrl(key: string, size: 200 | 400 | 800 | 1600 = 400): string {
  return `${API_URL}/media/${key}/${renditionFor(size, prefs.dataSaver())}.webp`;
}

export class AuthRequestError extends Error {}

async function readMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { message?: string };
    return body.message ?? fallback;
  } catch {
    return fallback;
  }
}

export async function sendOtp(phoneNumber: string): Promise<void> {
  const res = await fetch(`${API_URL}/api/auth/phone-number/send-otp`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(await appAuthHeaders()) },
    body: JSON.stringify({ phoneNumber }),
  });
  if (!res.ok)
    throw new AuthRequestError(await readMessage(res, ts("seller.errors.sendCodeFailed")));
}

/**
 * Returns the session token, or {consentRequired: true} when the number has no account yet (a correct code
 * creates nothing until the consent step sends it again with `consent`).
 */
export async function verifyOtp(
  phoneNumber: string,
  code: string,
  consent?: { marketing: boolean },
): Promise<string | { consentRequired: true }> {
  const res = await fetch(`${API_URL}/api/auth/phone-number/verify`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(await appAuthHeaders()) },
    body: JSON.stringify({
      phoneNumber,
      code,
      disableSession: false,
      ...(consent ? { acceptTerms: true, marketing: consent.marketing, channel: "app" } : {}),
    }),
  });
  if (!res.ok)
    throw new AuthRequestError(await readMessage(res, ts("seller.auth.codeDidntWork")));
  const peek = (await res
    .clone()
    .json()
    .catch(() => null)) as { consentRequired?: boolean } | null;
  if (peek?.consentRequired) return { consentRequired: true };
  const token = res.headers.get("set-auth-token");
  if (!token) throw new AuthRequestError(ts("seller.auth.signInDidntComplete"));
  return token;
}

export async function signOutRequest(token: string): Promise<void> {
  await fetch(`${API_URL}/api/auth/sign-out`, {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({}),
  }).catch(() => undefined);
}

export async function fetchDevOtp(phoneNumber: string): Promise<string | null> {
  if (!__DEV__) return null;
  try {
    const res = await fetch(`${API_URL}/dev/otp?phone=${encodeURIComponent(phoneNumber)}`);
    if (!res.ok) return null;
    const body = (await res.json()) as { code: string | null };
    return body.code;
  } catch {
    return null;
  }
}
