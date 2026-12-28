import * as Crypto from "expo-crypto";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { API_URL } from "./api";
import { appAuthHeaders } from "./client-id";
import { ts } from "@toumun/i18n/seller";

/*
 * "Continue with Google" for the app. The API runs Google sign-in in a system browser and sends back a
 * one-time code (never the session token) to toumunseller://auth. Only this app knows the verifier the
 * code is bound to, so only this app can swap it for the token (apps/api/src/modules/account/mobile-auth.ts).
 * Native Google sign-in (the account picker without a browser) needs @react-native-google-signin and the
 * Android/iOS OAuth client ids; this browser flow works without either.
 */

const APP = "seller";
const RETURN_URL = "toumunseller://auth";

export class GoogleSignInError extends Error {}
export type NeedsConsent = { consentRequired: true };

/** Which sign-in methods the API has switched on. Unreadable → treated as off (the buttons then explain). */
export async function fetchAuthOptions(): Promise<{ google: boolean; apple: boolean }> {
  try {
    const res = await fetch(`${API_URL}/auth/options`);
    if (!res.ok) return { google: false, apple: false };
    const body = (await res.json()) as { google?: boolean; apple?: boolean };
    return { google: Boolean(body.google), apple: Boolean(body.apple) };
  } catch {
    return { google: false, apple: false };
  }
}

const toBase64Url = (b64: string) => b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function randomVerifier(): string {
  const bytes = Crypto.getRandomBytes(32);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Returns the session token, null if the person closed the browser, or NeedsConsent when this Google account
 * has no NEIKart account yet: the app shows the consent step and calls again with `consent`.
 */
export async function signInWithGoogle(consent?: {
  marketing: boolean;
}): Promise<string | null | NeedsConsent> {
  const verifier = randomVerifier();
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, {
    encoding: Crypto.CryptoEncoding.BASE64,
  });
  const challenge = toBase64Url(digest);
  const consentQuery = consent ? `&consent=1&marketing=${consent.marketing ? 1 : 0}` : "";
  const start = `${API_URL}/auth/mobile/google?app=${APP}&challenge=${encodeURIComponent(challenge)}${consentQuery}`;
  const result = await WebBrowser.openAuthSessionAsync(start, RETURN_URL, {
    preferEphemeralSession: true,
  });
  if (result.type !== "success") return null;
  const query = Linking.parse(result.url).queryParams ?? {};
  const param = (k: string) => (typeof query[k] === "string" ? (query[k] as string) : null);
  const error = param("error");
  if (error === "consent" && !consent) return { consentRequired: true };
  if (error === "unavailable")
    throw new GoogleSignInError(ts("seller.auth.googleUnavailable"));
  const code = param("code");
  if (error || !code)
    throw new GoogleSignInError(ts("seller.auth.googleDidntFinish"));
  const res = await fetch(`${API_URL}/auth/mobile/exchange`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(await appAuthHeaders()) },
    body: JSON.stringify({ code, verifier }),
  });
  if (res.status === 429)
    throw new GoogleSignInError(ts("seller.auth.tooManyMinute"));
  const body = (await res.json().catch(() => ({}))) as { token?: string };
  if (!res.ok || !body.token)
    throw new GoogleSignInError(ts("seller.auth.googleDidntFinish"));
  return body.token;
}
