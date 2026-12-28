import { sql } from "drizzle-orm";
import type { SmsSafetySettings } from "@toumun/contracts";
import type { Db, Tx } from "../db";
import { db as appDb } from "../db";

/**
 * The SMS kill switch (phase3plan.md section 12, "SMS spend alerts and kill switch on"; runbook infra/runbooks/
 * sms-pumping.md). Admins can pause, separately:
 *  - signIn: sign-in codes to phone numbers (the usual target of SMS pumping): people use email or Google;
 *  - stepUp: security codes by SMS: they go by email instead where the account has one;
 *  - optional: order updates and other non-essential SMS;
 * and block number ranges (a prefix such as +9170000) that a pumping attack is hitting: no SMS of any kind goes to
 * them except delivery codes for a parcel already on its way.
 * Saved in `settings` (key sms_safety), read through a 15-second cache.
 */
export const SMS_SAFETY_KEY = "sms_safety";
export const SMS_SAFETY_DEFAULT: SmsSafetySettings = {
  paused: { signIn: false, stepUp: false, optional: false },
  blockedPrefixes: [],
};

let cache: { at: number; value: SmsSafetySettings } | null = null;
const TTL_MS = 15_000;
let override: SmsSafetySettings | null = null;

export function clearSmsSafetyCache() {
  cache = null;
}

/** Tests only: this process behaves as if these were saved (other test files, sharing the database, are unaffected). */
export function useSmsSafetyForTests(value: SmsSafetySettings | null) {
  override = value;
}

export async function smsSafety(db: Db | Tx = appDb): Promise<SmsSafetySettings> {
  if (override) return override;
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  try {
    const r = await db.execute<{ value: Partial<SmsSafetySettings> }>(sql`select value from settings where key = ${SMS_SAFETY_KEY}`);
    const v = r.rows[0]?.value ?? {};
    const value: SmsSafetySettings = {
      paused: { ...SMS_SAFETY_DEFAULT.paused, ...(v.paused ?? {}) },
      blockedPrefixes: Array.isArray(v.blockedPrefixes) ? v.blockedPrefixes : [],
    };
    cache = { at: Date.now(), value };
    return value;
  } catch (e) {
    // Fail open on a read error: blocking every sign-in code because of a hiccup would lock everyone out.
    console.warn("[sms-safety] settings unavailable:", e instanceof Error ? e.message : e);
    return SMS_SAFETY_DEFAULT;
  }
}

export const prefixBlocked = (s: SmsSafetySettings, phone: string) => s.blockedPrefixes.some((p) => phone.startsWith(p));

export const SIGN_IN_PAUSED_MESSAGE =
  "Sign-in codes by SMS are paused for a short while. Please sign in with email or Google, or try again later.";
