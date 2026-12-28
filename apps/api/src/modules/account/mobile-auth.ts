import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import { sql } from "drizzle-orm";
import { SESSION_DAYS } from "@toumun/auth/server";
import { db } from "../../db";
import { auth, googleEnabled } from "../../auth";
import { env } from "../../env";
import { memoryFailureStore, valkeyFailureStore, type FailureStore } from "../../lib/failure-store";
import { Valkey } from "../../lib/valkey";
import { authHeaders, requestIp } from "../../lib/client-ip";

/**
 * "Continue with Google" for the phone apps, without ever putting a session token in a custom-scheme URL
 * (any app can register a scheme and read what is sent to it). PKCE-style handoff:
 *
 *  1. The app makes a random verifier and sends challenge = base64url(sha256(verifier)) to
 *     GET /auth/mobile/google?app=customer|seller&challenge=… in a system browser session.
 *  2. That starts Better Auth's Google sign-in (state cookie in that browser) and returns to
 *     GET /auth/mobile/done, which reads the new session, keeps {token, challenge, app} under a random
 *     one-time code for 2 minutes and redirects to <scheme>://auth?code=….
 *  3. The app posts {code, verifier} to POST /auth/mobile/exchange. The code is deleted on first use
 *     (right or wrong verifier); only the holder of the verifier gets the bearer token.
 */

export const MOBILE_APPS = { customer: "toumun", seller: "toumunseller" } as const;
export type MobileApp = keyof typeof MOBILE_APPS;

const CODE_TTL_MS = 2 * 60_000;
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;
const CODE_RE = /^[A-Za-z0-9_-]{32,64}$/;

interface Handoff {
  token: string;
  challenge: string;
  app: MobileApp;
}

export interface HandoffStore {
  put(code: string, value: Handoff, ttlMs: number): Promise<void>;
  /** Returns and deletes in one step, so a code works once. */
  take(code: string): Promise<Handoff | null>;
}

export function memoryHandoffStore(): HandoffStore {
  const items = new Map<string, { value: Handoff; expires: number }>();
  return {
    async put(code, value, ttlMs) {
      const now = Date.now();
      for (const [k, v] of items) if (v.expires <= now) items.delete(k);
      items.set(code, { value, expires: now + ttlMs });
    },
    async take(code) {
      const hit = items.get(code);
      items.delete(code);
      return hit && hit.expires > Date.now() ? hit.value : null;
    },
  };
}

/** Valkey-backed (shared by every API process), falling back to memory while Valkey can't be reached. */
export function valkeyHandoffStore(client: Valkey, prefix: string): HandoffStore {
  const memory = memoryHandoffStore();
  const warn = (e: unknown) => console.warn("[mobile-auth] Valkey unavailable, using memory:", e instanceof Error ? e.message : e);
  return {
    async put(code, value, ttlMs) {
      try {
        await client.command("SET", `${prefix}${code}`, JSON.stringify(value), "PX", ttlMs);
      } catch (e) {
        warn(e);
        await memory.put(code, value, ttlMs);
      }
    },
    async take(code) {
      const local = await memory.take(code);
      if (local) return local;
      try {
        const raw = await client.command("GETDEL", `${prefix}${code}`);
        return typeof raw === "string" ? (JSON.parse(raw) as Handoff) : null;
      } catch (e) {
        warn(e);
        return null;
      }
    },
  };
}

const valkey = env.VALKEY_URL ? new Valkey(env.VALKEY_URL) : null;
let store: HandoffStore = valkey ? valkeyHandoffStore(valkey, `tb:${env.NODE_ENV}:mobile-handoff:`) : memoryHandoffStore();
// Exchange attempts per IP: 10 a minute.
const LIMIT = { windowMs: 60_000, max: 10 };
let attempts: FailureStore = valkey ? valkeyFailureStore(valkey, `tb:${env.NODE_ENV}:mobile-exchange:`, LIMIT) : memoryFailureStore(LIMIT);

/** Test helpers. */
export function useMemoryStoresForTests() {
  store = memoryHandoffStore();
  attempts = memoryFailureStore(LIMIT);
}

const b64url = (buf: Buffer) => buf.toString("base64url");
export const challengeOf = (verifier: string) => b64url(createHash("sha256").update(verifier).digest());

const appOf = (v: string | undefined): MobileApp | null => (v === "customer" || v === "seller" ? v : null);
const back = (app: MobileApp, query: string) => `${MOBILE_APPS[app]}://auth?${query}`;
const clientIp = (c: Context) => (requestIp(c) ?? "unknown");

/** Keeps a finished sign-in for the app and returns the one-time code. */
export async function issueHandoff(token: string, challenge: string, app: MobileApp): Promise<string> {
  const code = b64url(randomBytes(32));
  await store.put(code, { token, challenge, app }, CODE_TTL_MS);
  return code;
}

/** GET /auth/mobile/google — opened by the app in a system browser. */
export async function mobileGoogleStart(c: Context): Promise<Response> {
  const app = appOf(c.req.query("app"));
  const challenge = c.req.query("challenge") ?? "";
  if (!app || !CHALLENGE_RE.test(challenge)) return c.text("This sign-in link isn't valid. Go back to the app and try again.", 400);
  if (!googleEnabled) return c.redirect(back(app, "error=unavailable"));
  const done = (extra: string) => `${env.API_URL}/auth/mobile/done?app=${app}&challenge=${challenge}${extra}`;
  // A new account is only created after the app's consent step (it reopens this page with consent=1).
  const consented = c.req.query("consent") === "1";
  try {
    const { headers, response } = await auth.api.signInSocial({
      body: {
        provider: "google",
        callbackURL: done(""),
        errorCallbackURL: done("&error=1"),
        disableRedirect: true,
        ...(consented ? { requestSignUp: true, additionalData: { consent: "app", marketing: c.req.query("marketing") === "1" } } : {}),
      },
      headers: authHeaders(c),
      returnHeaders: true,
    });
    if (!response.url) return c.redirect(back(app, "error=google"));
    const res = c.redirect(response.url);
    // The OAuth state cookie lives in this browser session until Google sends the person back.
    for (const cookie of headers.getSetCookie()) res.headers.append("set-cookie", cookie);
    return res;
  } catch (e) {
    console.warn("[mobile-auth] couldn't start Google sign-in:", e instanceof Error ? e.message : e);
    return c.redirect(back(app, "error=google"));
  }
}

/** GET /auth/mobile/done — Better Auth's callbackURL after Google. Hands a one-time code to the app. */
export async function mobileGoogleDone(c: Context): Promise<Response> {
  const app = appOf(c.req.query("app"));
  const challenge = c.req.query("challenge") ?? "";
  if (!app || !CHALLENGE_RE.test(challenge)) return c.text("This sign-in link isn't valid. Go back to the app and try again.", 400);
  const errors = c.req.queries("error") ?? [];
  // No account for this Google address yet: the app shows the consent step, then starts again with consent=1.
  if (errors.includes("signup_disabled")) return c.redirect(back(app, "error=consent"));
  if (errors.length) return c.redirect(back(app, "error=google"));
  const session = await auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
  if (!session) return c.redirect(back(app, "error=google"));
  // Made in the browser, used by the app: app sessions slide at 60 days.
  await db.execute(sql`update sessions set expires_at = now() + make_interval(days => ${SESSION_DAYS.app}) where id = ${session.session.id}`);
  const code = await issueHandoff(session.session.token, challenge, app);
  return c.redirect(back(app, `code=${code}`));
}

/** POST /auth/mobile/exchange {code, verifier} → {token}. */
export async function mobileExchange(c: Context): Promise<Response> {
  const ip = clientIp(c);
  const key = `ip:${ip}`;
  if ((await attempts.lockedFor([key])) > 0) return c.json({ code: "TOO_MANY_REQUESTS", message: "Too many tries. Please wait a minute and try again." }, 429);
  await attempts.fail([key]);
  const body = (await c.req.json().catch(() => null)) as { code?: unknown; verifier?: unknown } | null;
  const code = typeof body?.code === "string" ? body.code : "";
  const verifier = typeof body?.verifier === "string" ? body.verifier : "";
  const invalid = () => c.json({ code: "INVALID_CODE", message: "Google sign-in didn't finish. Please try again." }, 400);
  if (!CODE_RE.test(code) || !VERIFIER_RE.test(verifier)) return invalid();
  const hit = await store.take(code);
  if (!hit) return invalid();
  const expected = Buffer.from(hit.challenge);
  const got = Buffer.from(challengeOf(verifier));
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return invalid();
  return c.json({ token: hit.token });
}
