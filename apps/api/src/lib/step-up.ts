import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { ORPCError } from "@orpc/server";
import { sql } from "drizzle-orm";
import type { Db } from "../db";
import { env, isProd } from "../env";
import { msg91OtpEnabled, sendEmail, sendOtpSms } from "./notify";
import { otpCodeUsed, takeOtpSend, waitMessage } from "./otp-guard";
import { sharedValkey, valkeyShortStore, type ShortStore } from "./valkey";
import { recordAuthEvent } from "./auth-stats";
import { prefixBlocked, smsSafety } from "./sms-safety";

/**
 * Step-up codes for sensitive actions (phase1plan.md: "step-up for sensitive actions", gap P10): changing the
 * phone number or email, a seller changing the payout account, setting a first password and deleting the
 * account. A 6-digit code goes to the phone on the account (or its email when there's no phone), lives
 * 10 minutes, allows 5 tries and is kept only as an HMAC in Valkey (memory while Valkey is unavailable).
 */

export const STEP_UP_PURPOSES = ["phone", "email", "payout", "password", "delete", "staff"] as const;
export type StepUpPurpose = (typeof STEP_UP_PURPOSES)[number];

const TTL_MS = 10 * 60_000;
const MAX_TRIES = 5;
/**
 * For actions people repeat in a row (adding several staff), a correct code is good for 5 minutes for the same kind
 * of action (phase3plan.md section 3: "fresh OTP or MFA within 5 minutes"), so an owner confirms once, not three
 * times, and isn't held up by the SMS limits. One-off changes (phone, email, payout account, password, deleting
 * the account) stay single-use.
 */
const GRANT_MS = 5 * 60_000;
const REPEATABLE = new Set<StepUpPurpose>(["staff"]);
const grantKey = (userId: string, purpose: string) => `grant:${userId}:${purpose}`;

let store: ShortStore = valkeyShortStore(
  sharedValkey(env.VALKEY_URL),
  `tb:${env.NODE_ENV}:stepup:`,
);
/** Development/test only: the last step-up code per user, for the dev helper and tests. */
export const devStepUpOutbox = new Map<string, string>();

export async function resetStepUpForTests(s?: ShortStore) {
  if (s) store = s;
  await store.reset();
  devStepUpOutbox.clear();
}

const hash = (userId: string, purpose: string, code: string) =>
  createHmac("sha256", env.BETTER_AUTH_SECRET).update(`${userId}:${purpose}:${code}`).digest("hex");

const realEmail = (email: string | null | undefined) =>
  email && !email.endsWith(".invalid") && !email.includes("@phone.") ? email : null;
export const maskPhone = (p: string) => `+91 ••••• ${p.slice(-5)}`;
export const maskEmail = (e: string) => {
  const [name = "", domain = ""] = e.split("@");
  return `${name.slice(0, 2)}${"•".repeat(Math.max(1, Math.min(6, name.length - 2)))}@${domain}`;
};

export interface StepUpSent {
  channel: "sms" | "email";
  to: string;
  /** Development only: the code, since no SMS or email goes out locally. */
  devCode: string | null;
}

export async function startStepUp(
  db: Db,
  userId: string,
  purpose: StepUpPurpose,
  ip: string | null,
): Promise<StepUpSent> {
  const r = await db.execute<{
    phone_number: string | null;
    email: string;
    email_verified: boolean;
  }>(sql`
    select phone_number, email, email_verified from users where id = ${userId}`);
  const u = r.rows[0];
  if (!u) throw new ORPCError("UNAUTHORIZED", { message: "Please sign in to continue." });
  const email = u.email_verified ? realEmail(u.email) : null;
  // SMS kill switch: security codes go by email instead while SMS codes are paused or the number's range is blocked.
  const safety = await smsSafety();
  if (u.phone_number && (safety.paused.stepUp || prefixBlocked(safety, u.phone_number))) {
    if (!email)
      throw new ORPCError("SERVICE_UNAVAILABLE", {
        message: "Security codes by SMS are paused for a short while. Please try again later, or add an email to your account.",
      });
    u.phone_number = null;
  }
  if (!u.phone_number && !email)
    throw new ORPCError("BAD_REQUEST", {
      message: "Add a mobile number or confirm your email first, so we can send you a code.",
    });
  if (u.phone_number) {
    const wait = await takeOtpSend({ phone: u.phone_number, ip });
    if (wait > 0) throw new ORPCError("TOO_MANY_REQUESTS", { message: waitMessage(wait) });
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await store.set(
    `${userId}:${purpose}`,
    JSON.stringify({ h: hash(userId, purpose, code), tries: 0, p: u.phone_number ?? null }),
    TTL_MS,
  );
  if (!isProd) devStepUpOutbox.set(userId, code);
  if (u.phone_number) {
    if (msg91OtpEnabled) await sendOtpSms(u.phone_number, code);
    else if (isProd)
      throw new ORPCError("SERVICE_UNAVAILABLE", {
        message: "We can't send codes right now. Please try again later.",
      });
    else console.info(`[dev] step-up code for ${u.phone_number}: ${code}`);
    recordAuthEvent(db, { event: "otp_sent", method: "step_up" });
    return { channel: "sms", to: maskPhone(u.phone_number), devCode: isProd ? null : code };
  }
  await sendEmail(
    email!,
    "Your NEIKart security code",
    `Your NEIKart security code is ${code}.\n\nIt works for 10 minutes. We asked for it because someone (hopefully you) is changing an important setting on your account.\nIf this wasn't you, don't share the code and change your password.\n\nNEIKart, Churachandpur`,
  );
  return { channel: "email", to: maskEmail(email!), devCode: isProd ? null : code };
}

/**
 * Checks a step-up code. `consume: false` keeps a correct code for the follow-up call (e.g. when another
 * code still has to be checked first). Throws FORBIDDEN with a plain sentence when it isn't right.
 */
export async function requireStepUp(
  userId: string,
  purpose: StepUpPurpose,
  code: string | undefined | null,
  opts: { consume?: boolean } = {},
) {
  const key = `${userId}:${purpose}`;
  if (REPEATABLE.has(purpose) && (await store.get(grantKey(userId, purpose)))) return;
  const fail = (message: string) =>
    new ORPCError("FORBIDDEN", { message, data: { stepUpRequired: true } });
  if (!code) throw fail("For your security, confirm with the code we send you first.");
  const raw = await store.get(key);
  const saved = raw ? (JSON.parse(raw) as { h: string; tries: number; p?: string | null }) : null;
  if (!saved) throw fail("That security code has expired. Ask for a new one.");
  if (saved.tries >= MAX_TRIES) {
    await store.del(key);
    throw fail("Too many wrong codes. Ask for a new one.");
  }
  const a = Buffer.from(saved.h);
  const b = Buffer.from(hash(userId, purpose, code));
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    await store.set(key, JSON.stringify({ ...saved, tries: saved.tries + 1 }), TTL_MS);
    throw fail("That security code isn't right. Check it and try again.");
  }
  if (saved.p) await otpCodeUsed(saved.p);
  if (REPEATABLE.has(purpose)) await store.set(grantKey(userId, purpose), "1", GRANT_MS);
  if (opts.consume !== false) await store.del(key);
}

/** Test helper: as if the person had just confirmed this kind of action with a code. */
export const grantStepUpForTests = (userId: string, purpose: StepUpPurpose) =>
  store.set(grantKey(userId, purpose), "1", GRANT_MS);

/** Drops a code that was checked with `consume: false`. */
export const consumeStepUp = (userId: string, purpose: StepUpPurpose) =>
  store.del(`${userId}:${purpose}`);
