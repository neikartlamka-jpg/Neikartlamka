import { Platform } from "react-native";
import type * as PasskeysModule from "react-native-passkeys";
import * as SecureStore from "expo-secure-store";
import { API_URL } from "./api-client-factory";
import { appAuthHeaders } from "./client-id";
import type { AppTranslate as Translate } from "@toumun/i18n/app";
import { tNow } from "./i18n";

/*
 * Passkeys in the app (phase1plan.md: "passkey offered after first sign-in", at launch). The app uses the same
 * Better Auth endpoints and relying party (PASSKEY_RP_ID) as the websites, so one passkey works on the website
 * and in the apps. The phone's own prompt (Face ID / Touch ID on iPhone, fingerprint or screen lock on
 * Android) comes from react-native-passkeys (AuthenticationServices / Credential Manager).
 *
 * Hidden, never an error, until all of these are set up:
 *  - the build has EXPO_PUBLIC_PASSKEY_RP_ID (app.config.ts adds the iOS `webcredentials:` domain);
 *  - GET /auth/options says the API accepts this platform for that relying party (apps/api/src/env.ts:
 *    APPLE_TEAM_ID for iPhone, the release SHA-256 fingerprints for Android);
 *  - the website's /.well-known files list the app (apple-app-site-association `webcredentials`, assetlinks
 *    `get_login_creds`), which the API can't check: if they're missing the phone refuses and we say so once.
 * The app's web build never offers passkeys: the websites have their own.
 */

const RP_ID = (process.env.EXPO_PUBLIC_PASSKEY_RP_ID ?? "").trim().toLowerCase();
const PUBLIC_HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/;
/** POSTs that carry the challenge cookie need an origin the API trusts (Better Auth's CSRF check). */
const AUTH_ORIGIN =
  process.env.EXPO_PUBLIC_AUTH_ORIGIN?.trim() ||
  (/^https?:\/\/[^/]+/.exec(API_URL)?.[0] ?? API_URL);
const CHALLENGE_COOKIE = /((?:__Secure-)?[\w.-]*better-auth-passkey)=([^;,\s]+)/;
/** Set once this phone has a passkey for NEIKart: the sign-in screen then offers it first. */
const HAS_PASSKEY_KEY = "tb_passkey_on_device";
const SNOOZE_KEY = "tb_passkey_offer_snoozed_at";
const SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;
const APP_LABEL = "NEIKart app";

/** `reason` lets callers react to a case whatever the language the message is in. */
export class PasskeyError extends Error {
  constructor(
    message: string,
    readonly reason?: "already" | "none",
  ) {
    super(message);
  }
}

type PasskeyLib = typeof PasskeysModule;
let lib: Promise<PasskeyLib | null> | null = null;
/** Loaded lazily so a build without the native module (or an old phone) just hides passkeys. */
function loadLib(): Promise<PasskeyLib | null> {
  lib ??= import("react-native-passkeys")
    .then((m) => (m.isSupported() ? m : null))
    .catch(() => null);
  return lib;
}

let available: Promise<boolean> | null = null;
/** True when this phone, this build and the API are all set up for passkeys. Never throws. */
export function passkeysAvailable(): Promise<boolean> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return Promise.resolve(false);
  if (!PUBLIC_HOST.test(RP_ID)) return Promise.resolve(false);
  const os = Platform.OS === "ios" ? "ios" : "android";
  available ??= (async () => {
    try {
      const res = await fetch(`${API_URL}/auth/options`);
      if (!res.ok) return false;
      const body = (await res.json()) as {
        passkey?: { rpId?: string; ios?: boolean; android?: boolean };
      };
      if (body.passkey?.rpId !== RP_ID || body.passkey[os] !== true) return false;
      return (await loadLib()) !== null;
    } catch {
      return false;
    }
  })();
  // Offline or a hiccup: ask again next time instead of hiding passkeys for the whole session.
  return available.then((ok) => {
    if (!ok) available = null;
    return ok;
  });
}

/** "Sign in with fingerprint" / "Sign in with Face ID or Touch ID". */
export function passkeySignInLabel(t: Translate = tNow()): string {
  return t(Platform.OS === "ios" ? "app.passkey.signInIos" : "app.passkey.signInAndroid");
}

export async function hasPasskeyOnDevice(): Promise<boolean> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return false;
  try {
    return (await SecureStore.getItemAsync(HAS_PASSKEY_KEY)) === "1";
  } catch {
    return false;
  }
}
async function rememberPasskey(): Promise<void> {
  await SecureStore.setItemAsync(HAS_PASSKEY_KEY, "1").catch(() => undefined);
}
/** The passkey was removed (on the website or from the phone's password manager): stop offering it first. */
async function forgetPasskey(): Promise<void> {
  await SecureStore.deleteItemAsync(HAS_PASSKEY_KEY).catch(() => undefined);
}

export async function passkeyOfferSnoozed(): Promise<boolean> {
  const at = Number((await SecureStore.getItemAsync(SNOOZE_KEY).catch(() => null)) ?? 0);
  return Number.isFinite(at) && Date.now() - at < SNOOZE_MS;
}
/** "Not now": ask again in 30 days. */
export async function snoozePasskeyOffer(): Promise<void> {
  await SecureStore.setItemAsync(SNOOZE_KEY, String(Date.now())).catch(() => undefined);
}

let justSignedIn = false;
/** The sign-in screen calls this after a phone, email, Google or Apple sign-in (not a passkey one). */
export function markJustSignedIn(): void {
  justSignedIn = true;
}
/** Read once by the auth context: whether to offer "Sign in faster next time". */
export function takeJustSignedIn(): boolean {
  const was = justSignedIn;
  justSignedIn = false;
  return was;
}

/** Whether to show the offer now: just signed in, set up, no passkey here yet, not snoozed. */
export async function shouldOfferPasskey(): Promise<boolean> {
  if (!(await passkeysAvailable())) return false;
  if (await hasPasskeyOnDevice()) return false;
  return !(await passkeyOfferSnoozed());
}

async function authFetch(
  path: string,
  opts: { token?: string | null; cookie?: string | null; body?: unknown },
): Promise<Response> {
  const post = opts.body !== undefined;
  return fetch(`${API_URL}/api/auth${path}`, {
    method: post ? "POST" : "GET",
    // The challenge cookie is passed by hand: no shared cookie jar between the two calls.
    credentials: "omit",
    headers: {
      accept: "application/json",
      ...(await appAuthHeaders()),
      ...(post ? { "content-type": "application/json", origin: AUTH_ORIGIN } : {}),
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.cookie ? { cookie: opts.cookie } : {}),
    },
    body: post ? JSON.stringify(opts.body) : undefined,
  });
}

function challengeCookie(res: Response): string {
  const m = CHALLENGE_COOKIE.exec(res.headers.get("set-cookie") ?? "");
  if (!m) throw new PasskeyError(tNow()("app.passkey.couldntStart"));
  return `${m[1]}=${m[2]}`;
}

/** Cancelled by the person → null; anything else → a sentence to show. */
function nativeError(e: unknown, action: "create" | "get"): PasskeyError | null {
  const err = e as { code?: string; message?: string } | null;
  const text = `${err?.code ?? ""} ${err?.message ?? ""}`;
  if (/cancel/i.test(text)) return null;
  const t = tNow();
  if (/InvalidState|already/i.test(text))
    return new PasskeyError(t("app.passkey.already"), "already");
  if (/NotConfigured|not properly configured|NoCredential|no matching|no credentials/i.test(text))
    return action === "create"
      ? new PasskeyError(t("app.passkey.notReady"))
      : new PasskeyError(t("app.passkey.notFound"), "none");
  return new PasskeyError(
    t(action === "create" ? "app.passkey.setupFailed" : "app.passkey.didntWork"),
  );
}

function deviceName(): string {
  if (Platform.OS === "ios") return `${Platform.isPad ? "iPad" : "iPhone"}, ${APP_LABEL}`;
  return `Android phone, ${APP_LABEL}`;
}

/**
 * "Sign in faster next time": makes a passkey for the signed-in person (needs a fresh session, so only right
 * after sign-in). Returns false when they closed the phone's prompt.
 */
export async function createPasskey(token: string): Promise<boolean> {
  const t = tNow();
  const m = await loadLib();
  if (!m) throw new PasskeyError(t("app.passkey.unavailable"));
  const name = deviceName();
  const start = await authFetch(
    `/passkey/generate-register-options?name=${encodeURIComponent(name)}`,
    { token },
  );
  if (start.status === 401 || start.status === 403) throw new PasskeyError(t("app.passkey.reauth"));
  if (!start.ok) throw new PasskeyError(t("app.passkey.couldntStart"));
  const cookie = challengeCookie(start);
  const options = (await start.json()) as Parameters<PasskeyLib["create"]>[0];
  let credential: Awaited<ReturnType<PasskeyLib["create"]>>;
  try {
    credential = await m.create(options);
  } catch (e) {
    const err = nativeError(e, "create");
    if (!err) return false;
    if (err.reason === "already") await rememberPasskey();
    throw err;
  }
  if (!credential) return false;
  const done = await authFetch("/passkey/verify-registration", {
    token,
    cookie,
    // getPublicKey() is a function: JSON leaves it out, the rest is the standard registration response.
    body: { response: credential, name },
  });
  if (!done.ok) throw new PasskeyError(t("app.passkey.saveFailed"));
  await rememberPasskey();
  return true;
}

/** Signs in with a passkey on this phone. Returns the session token, or null when the prompt was closed. */
export async function signInWithPasskey(): Promise<string | null> {
  const t = tNow();
  const m = await loadLib();
  if (!m) throw new PasskeyError(t("app.passkey.unavailable"));
  const start = await authFetch("/passkey/generate-authenticate-options", {});
  if (start.status === 429) throw new PasskeyError(t("app.passkey.tooMany"));
  if (!start.ok) throw new PasskeyError(t("app.passkey.unreachable"));
  const cookie = challengeCookie(start);
  const options = (await start.json()) as Parameters<PasskeyLib["get"]>[0];
  let assertion: Awaited<ReturnType<PasskeyLib["get"]>>;
  try {
    assertion = await m.get(options);
  } catch (e) {
    const err = nativeError(e, "get");
    if (!err) return null;
    if (err.reason === "none") await forgetPasskey();
    throw err;
  }
  if (!assertion) return null;
  const done = await authFetch("/passkey/verify-authentication", {
    cookie,
    body: { response: assertion },
  });
  const body = (await done.json().catch(() => ({}))) as { session?: { token?: string } };
  const token = done.headers.get("set-auth-token") ?? body.session?.token ?? null;
  if (!done.ok || !token) {
    // 401: the API doesn't know this passkey any more (removed on the website).
    if (done.status === 401) await forgetPasskey();
    throw new PasskeyError(
      t(done.status === 429 ? "app.passkey.tooMany" : "app.passkey.didntWork"),
    );
  }
  await rememberPasskey();
  return token;
}
