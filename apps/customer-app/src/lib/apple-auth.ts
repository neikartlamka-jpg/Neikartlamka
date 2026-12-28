import { Platform } from "react-native";
import * as AppleAuthentication from "expo-apple-authentication";
import * as Crypto from "expo-crypto";
import { API_URL } from "./api-client-factory";
import { appAuthHeaders } from "./client-id";
import { tNow } from "./i18n";

/*
 * Sign in with Apple on iPhone and iPad (App Store rule 4.8). Apple's sheet returns an identity token bound
 * to a random nonce; the API checks it against APPLE_BUNDLE_IDS (packages/auth/src/server.ts).
 * A new account is only created after the consent step: the first answer for a new Apple ID is
 * "signup disabled", then the same token is sent again with the consent (it stays valid for a few minutes).
 */

export type NeedsConsent = { consentRequired: true };
export class AppleSignInError extends Error {}

interface Pending {
  token: string;
  nonce: string;
  user?: { name?: { firstName?: string; lastName?: string }; email?: string };
}
let pending: Pending | null = null;

/** Only iOS has the system sheet; Android and the web never show the button. */
export async function appleAvailable(): Promise<boolean> {
  if (Platform.OS !== "ios") return false;
  return AppleAuthentication.isAvailableAsync().catch(() => false);
}

async function submit(
  p: Pending,
  consent?: { marketing: boolean },
): Promise<string | NeedsConsent> {
  const res = await fetch(`${API_URL}/api/auth/sign-in/social`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(await appAuthHeaders()) },
    body: JSON.stringify({
      provider: "apple",
      idToken: { token: p.token, nonce: p.nonce, ...(p.user ? { user: p.user } : {}) },
      ...(consent
        ? { requestSignUp: true, additionalData: { consent: "app", marketing: consent.marketing } }
        : {}),
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { token?: string; message?: string };
  const t = tNow();
  if (!res.ok) {
    if (res.status === 401 && /signup disabled/i.test(body.message ?? "") && !consent)
      return { consentRequired: true };
    if (res.status === 429) throw new AppleSignInError(body.message || t("app.auth.tooManyTries"));
    throw new AppleSignInError(t("app.auth.appleUnfinished"));
  }
  const token = res.headers.get("set-auth-token") ?? body.token;
  if (!token) throw new AppleSignInError(t("app.auth.appleUnfinished"));
  pending = null;
  return token;
}

/**
 * Without `consent`: opens Apple's sheet. With `consent`: sends the token from the last sheet again, after the
 * consent step. Returns the session token, null when the person closed the sheet, or NeedsConsent.
 */
export async function signInWithApple(consent?: {
  marketing: boolean;
}): Promise<string | null | NeedsConsent> {
  if (consent && pending) return submit(pending, consent);
  const nonce = Array.from(Crypto.getRandomBytes(16), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  let cred: AppleAuthentication.AppleAuthenticationCredential;
  try {
    cred = await AppleAuthentication.signInAsync({
      requestedScopes: [
        AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
        AppleAuthentication.AppleAuthenticationScope.EMAIL,
      ],
      nonce,
    });
  } catch (e) {
    if ((e as { code?: string }).code === "ERR_REQUEST_CANCELED") return null;
    throw new AppleSignInError(tNow()("app.auth.appleNotOpened"));
  }
  if (!cred.identityToken) throw new AppleSignInError(tNow()("app.auth.appleUnfinishedShort"));
  // Apple shares the name only the first time; keep it for the account.
  const name =
    cred.fullName?.givenName || cred.fullName?.familyName
      ? {
          firstName: cred.fullName.givenName ?? undefined,
          lastName: cred.fullName.familyName ?? undefined,
        }
      : undefined;
  pending = {
    token: cred.identityToken,
    nonce,
    user:
      name || cred.email
        ? { ...(name ? { name } : {}), ...(cred.email ? { email: cred.email } : {}) }
        : undefined,
  };
  return submit(pending);
}
