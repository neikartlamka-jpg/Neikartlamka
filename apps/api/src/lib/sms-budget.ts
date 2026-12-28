import { env } from "../env";
import { adminAlertEmails } from "./message-settings";
import { sendEmail } from "./notify";
import { prefixBlocked, smsSafety } from "./sms-safety";
import { sharedValkey, valkeyShortStore, type ShortStore } from "./valkey";

/**
 * SMS spend control (phase1plan.md "Protection of the SMS budget", gap P2):
 *
 *  - Every SMS that goes out is counted against today's spend (India time). Once the day passes
 *    SMS_DAILY_CAP_RUPEES, the admins get one alert that day and optional SMS (order updates, alerts) are
 *    held back. Sign-in codes, step-up codes and delivery codes are never blocked by the cap.
 *  - More than SMS_SPIKE_PER_PREFIX_HOUR messages in an hour to one number prefix (+91 and the next five
 *    digits) alerts the admins once that hour: the usual sign of SMS pumping. Only the prefix is reported.
 *
 * The kill switch (pause sign-in codes, security codes or optional SMS; block number ranges) is lib/sms-safety.ts,
 * checked here for every SMS.
 */

export type SmsKind = "otp" | "delivery_code" | "other";

let store: ShortStore = valkeyShortStore(sharedValkey(env.VALKEY_URL), `tb:${env.NODE_ENV}:sms:`);
let alertSink: (subject: string, text: string) => Promise<void> = defaultAlert;

/** Test helpers. */
export function useSmsBudgetStoreForTests(
  s: ShortStore,
  sink?: (subject: string, text: string) => Promise<void>,
) {
  store = s;
  if (sink) alertSink = sink;
}

const DAY_MS = 26 * 60 * 60_000;
const HOUR_MS = 60 * 60_000;

/** "2026-12-25" in India time, so the budget resets at local midnight. */
export function istDay(now = Date.now()): string {
  return new Date(now + 5.5 * HOUR_MS).toISOString().slice(0, 10);
}

/** "+9198765" — enough to see a pumped range, never a whole number. */
export const numberPrefix = (phone: string) => phone.slice(0, 8);

async function defaultAlert(subject: string, text: string) {
  console.warn(`[sms-budget] ${subject}`);
  const to = await adminAlertEmails().catch(() => []);
  for (const addr of to) await sendEmail(addr, subject, text).catch(() => undefined);
}

/**
 * Called just before an SMS is sent. Returns false when the message should be held back (only optional
 * SMS, once today's cap is spent). Never throws: a budget hiccup must not stop a sign-in code.
 */
export async function allowSms(phone: string, kind: SmsKind, now = Date.now()): Promise<boolean> {
  try {
    // Kill switch: a blocked number range gets nothing but delivery codes; paused optional SMS are held.
    const safety = await smsSafety();
    if (kind !== "delivery_code" && prefixBlocked(safety, phone)) return false;
    if (kind === "other" && safety.paused.optional) return false;
    const day = istDay(now);
    const capPaise = Math.round(env.SMS_DAILY_CAP_RUPEES * 100);
    const exempt = kind === "otp" || kind === "delivery_code";
    const spent = Number((await store.get(`spend:${day}`)) ?? 0);
    if (!exempt && spent >= capPaise) return false;
    const after = await store.incr(`spend:${day}`, DAY_MS, env.SMS_COST_PAISE);
    if (after >= capPaise && (await store.setIfAbsent(`cap-alert:${day}`, "1", DAY_MS)))
      await alertSink(
        "NEIKart: today's SMS budget is used up",
        `SMS spend today has reached ₹${(after / 100).toFixed(2)} (cap ₹${env.SMS_DAILY_CAP_RUPEES}).\n` +
          "Sign-in and delivery codes still go out; other SMS are held until midnight.\n" +
          "If this is unexpected, check the OTP logs for SMS pumping.",
      );
    const hour = Math.floor(now / HOUR_MS);
    const prefix = numberPrefix(phone);
    const perPrefix = await store.incr(`prefix:${hour}:${prefix}`, HOUR_MS);
    if (
      perPrefix > env.SMS_SPIKE_PER_PREFIX_HOUR &&
      (await store.setIfAbsent(`spike-alert:${hour}:${prefix}`, "1", HOUR_MS))
    )
      await alertSink(
        "NEIKart: unusual SMS volume",
        `More than ${env.SMS_SPIKE_PER_PREFIX_HOUR} SMS in the last hour went to numbers starting ${prefix}.\n` +
          "This is a common sign of SMS pumping. Consider pausing sign-ups if it continues.",
      );
    return true;
  } catch (e) {
    console.warn("[sms-budget] check failed:", e instanceof Error ? e.message : e);
    return true;
  }
}

/** Today's SMS spend so far in paise (India time), for the admin's SMS safety card. */
export async function todaySmsSpendPaise(now = Date.now()): Promise<number> {
  try {
    return Number((await store.get(`spend:${istDay(now)}`)) ?? 0);
  } catch {
    return 0;
  }
}
