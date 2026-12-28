import { allowedOrigins, env } from "../env";
import { istDay } from "./sms-budget";
import { sharedValkey, valkeyShortStore, type ShortStore } from "./valkey";

/**
 * Who may ask for an SMS code, and how often (phase1plan.md "Protection of the SMS budget", phase3plan.md section 3).
 * Counted in Valkey, so every API process and restart shares the same count; in memory only while Valkey
 * isn't configured or reachable. Better Auth's own limiter (3 a minute per address) still runs after this.
 *
 *  - per phone number: 1 every 30 seconds, 3 every 10 minutes, 5 a day
 *  - per app install (`x-device-id`, sent by the phone apps): 5 every 10 minutes, 15 a day
 *  - per client address: 20 every 15 minutes, 100 a day. Looser than the plan's 10 an hour on purpose: mobile
 *    networks in Manipur put many customers behind one address (carrier NAT), and the phone, install and
 *    Turnstile checks carry the real weight.
 *
 * Websites also pass an invisible Cloudflare Turnstile check first, when TURNSTILE_SECRET_KEY is set.
 */

const SEC = 1000;
const MIN = 60 * SEC;
const DAY_MS = 26 * 60 * MIN;

type Window = { ms: number; max: number } | { day: true; max: number };
export const OTP_LIMITS: Record<"phone" | "ip" | "device", Window[]> = {
  phone: [{ ms: 30 * SEC, max: 1 }, { ms: 10 * MIN, max: 3 }, { day: true, max: 5 }],
  device: [{ ms: 10 * MIN, max: 5 }, { day: true, max: 15 }],
  ip: [{ ms: 15 * MIN, max: 20 }, { day: true, max: 100 }],
};

let store: ShortStore = valkeyShortStore(sharedValkey(env.VALKEY_URL), `tb:${env.NODE_ENV}:otp:`);

/** Test helper: start from empty counters (or use a given store). */
export async function resetOtpLimits(s?: ShortStore) {
  if (s) store = s;
  await store.reset();
}

export interface OtpRequester {
  phone: string;
  ip: string | null;
  deviceId?: string | null;
}

/** An app install id as the phone apps send it (anything else is ignored). */
export const validDeviceId = (id: string | null | undefined): id is string =>
  Boolean(id && /^[A-Za-z0-9_-]{8,64}$/.test(id));

/**
 * Counts one send for this phone, address and device. Returns 0 when it may go ahead, otherwise the seconds
 * until the tightest exceeded window ends (nothing is counted then).
 */
export async function takeOtpSend(who: OtpRequester, now = Date.now()): Promise<number> {
  const day = istDay(now);
  const dayEnds = Date.parse(`${day}T00:00:00+05:30`) + 24 * 60 * MIN;
  const checks: { key: string; max: number; ttl: number; ends: number }[] = [];
  const add = (scope: keyof typeof OTP_LIMITS, id: string | null | undefined) => {
    if (!id) return;
    for (const w of OTP_LIMITS[scope]) {
      if ("day" in w) {
        checks.push({ key: `${scope}:${id}:d${day}`, max: w.max, ttl: DAY_MS, ends: dayEnds });
      } else {
        const slot = Math.floor(now / w.ms);
        checks.push({ key: `${scope}:${id}:${w.ms}:${slot}`, max: w.max, ttl: w.ms, ends: (slot + 1) * w.ms });
      }
    }
  };
  add("phone", who.phone);
  add("ip", who.ip);
  add("device", validDeviceId(who.deviceId) ? who.deviceId : null);

  let waitUntil = 0;
  for (const c of checks)
    if (Number((await store.get(c.key)) ?? 0) >= c.max) waitUntil = Math.max(waitUntil, c.ends);
  if (waitUntil) return Math.max(1, Math.ceil((waitUntil - now) / 1000));
  for (const c of checks) await store.incr(c.key, c.ttl);
  return 0;
}

/**
 * A code for this number was just used successfully, so the 30-second wait between sends (meant to stop rapid
 * re-sends of an unused code) ends: e.g. a security code right after signing in. The 10-minute and daily counts stay.
 */
export async function otpCodeUsed(phone: string, now = Date.now()): Promise<void> {
  for (const w of OTP_LIMITS.phone)
    if (!("day" in w) && w.max === 1) await store.del(`phone:${phone}:${w.ms}:${Math.floor(now / w.ms)}`);
}

/** "Try again in 12 minutes" / "tomorrow". */
export function waitMessage(seconds: number): string {
  if (seconds > 3 * 60 * 60)
    return "You've asked for too many codes today. Please try again tomorrow.";
  if (seconds <= 60)
    return `Please wait ${seconds} second${seconds === 1 ? "" : "s"} before asking for another code.`;
  const mins = Math.ceil(seconds / 60);
  return `Too many codes asked for. Please try again in ${mins} minute${mins === 1 ? "" : "s"}.`;
}

export const turnstileEnabled = Boolean(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY);

/** Only the websites can show the Turnstile widget; requests from our sites carry their Origin. */
export const fromWebsite = (origin: string | undefined | null) =>
  Boolean(origin && allowedOrigins.includes(origin));

let verifier: (token: string) => Promise<boolean> = siteverify;
let checking = turnstileEnabled;
/** Test helper: switch the check on with a stand-in for Cloudflare (null → back to the configured state). */
export const useTurnstileVerifierForTests = (fn: ((token: string) => Promise<boolean>) | null) => {
  verifier = fn ?? siteverify;
  checking = fn ? true : turnstileEnabled;
};

/**
 * Cloudflare's server-side check. The visitor's address is not sent. A Cloudflare outage lets the request
 * through (the rate limits above still apply); a failed or missing token does not.
 */
async function siteverify(token: string): Promise<boolean> {
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY ?? "", response: token }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return true;
    const out = (await res.json().catch(() => null)) as { success?: boolean } | null;
    return out?.success === true;
  } catch (e) {
    console.warn(
      "[turnstile] couldn't reach Cloudflare, letting the request through:",
      e instanceof Error ? e.message : e,
    );
    return true;
  }
}

/**
 * True when the request may go ahead: Turnstile off, a valid token from one of our websites, or one of our apps
 * (which can't show the widget and send their install id instead; app attestation comes with the store builds).
 * A request that is neither (no website Origin and no install id, e.g. a script) is refused while Turnstile is on.
 */
export async function passesTurnstile(
  origin: string | undefined | null,
  token: unknown,
  deviceId?: string | null,
): Promise<boolean> {
  if (!checking) return true;
  if (!fromWebsite(origin)) return validDeviceId(deviceId);
  if (typeof token !== "string" || token.length < 10 || token.length > 4096) return false;
  return verifier(token);
}
