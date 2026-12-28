import { timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import { sql } from "drizzle-orm";
import { normalizeIndianMobile } from "@toumun/utils/phone";
import { auth } from "../../auth";
import { db } from "../../db";
import { fromWebsite, otpCodeUsed, passesTurnstile, takeOtpSend, waitMessage } from "../../lib/otp-guard";
import { recordSignUpConsent } from "./consent";
import { authHeaders, requestIp } from "../../lib/client-ip";
import { prefixBlocked, SIGN_IN_PAUSED_MESSAGE, smsSafety } from "../../lib/sms-safety";

/**
 * Phone OTP routes in front of Better Auth's (phase1plan.md 9.9 and "Protection of the SMS budget"):
 *
 *  POST /api/auth/phone-number/send-otp {phoneNumber, turnstileToken?}
 *    Turnstile on the websites (when configured), then the per-phone / per-address / per-device limits
 *    (lib/otp-guard.ts), then Better Auth sends the code.
 *
 *  POST /api/auth/phone-number/verify {phoneNumber, code, acceptTerms?, marketing?}
 *    A number that has no account yet is only signed up once the person has agreed to the terms: without
 *    `acceptTerms: true`, a *correct* code answers {status: false, consentRequired: true} and is kept, so the
 *    app shows the consent step and sends the same code again with acceptTerms. A wrong code goes to Better Auth
 *    as usual (counted as a wrong try), so this never tells a stranger whether a number is registered.
 *    The consent is written to `consents` as soon as the account exists.
 */

export const PHONE_AUTH_PATHS = ["/phone-number/send-otp", "/phone-number/verify"] as const;

const MAX_TRIES = 5;
const clientIp = (c: Context) =>
  requestIp(c);

function forward(c: Context, body: Record<string, unknown>): Promise<Response> {
  const headers = authHeaders(c);
  headers.delete("content-length");
  headers.set("content-type", "application/json");
  return auth.handler(
    new Request(c.req.raw.url, { method: "POST", headers, body: JSON.stringify(body) }),
  );
}

/** True when `code` is the live, unspent code for this phone (nothing is changed). */
async function codeMatches(phone: string, code: string): Promise<boolean> {
  const r = await db.execute<{ value: string; expires_at: Date }>(sql`
    select value, expires_at from verifications where identifier = ${`phone-number-otp-${phone}`} order by created_at desc limit 1`);
  const row = r.rows[0];
  if (!row || new Date(row.expires_at).getTime() < Date.now()) return false;
  const [stored = "", tries = "0"] = row.value.split(":");
  if (Number(tries) >= MAX_TRIES) return false;
  const a = Buffer.from(stored);
  const b = Buffer.from(code);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function phoneAuthRoute(c: Context): Promise<Response> {
  const path = c.req.path.replace(/^\/api\/auth/, "");
  const raw = (await c.req.raw
    .clone()
    .json()
    .catch(() => null)) as Record<string, unknown> | null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    return c.json({ code: "INVALID_BODY", message: "Send a JSON body." }, 400);
  const phone = typeof raw.phoneNumber === "string" ? raw.phoneNumber : "";
  const origin = c.req.header("origin");

  if (path === "/phone-number/send-otp") {
    // An invalid number is refused by Better Auth's validator; don't spend the limits on it.
    if (normalizeIndianMobile(phone) !== phone) return forward(c, { phoneNumber: phone });
    if (!(await passesTurnstile(origin, raw.turnstileToken, c.req.header("x-device-id"))))
      return c.json(
        {
          code: "TURNSTILE_FAILED",
          message: "We couldn't check this browser. Please reload the page and try again.",
        },
        400,
      );
    // SMS kill switch (lib/sms-safety.ts): sign-in codes paused, or this number range blocked during pumping.
    const safety = await smsSafety();
    if (safety.paused.signIn || prefixBlocked(safety, phone))
      return c.json({ code: "SMS_PAUSED", message: SIGN_IN_PAUSED_MESSAGE }, 503);
    const wait = await takeOtpSend({
      phone,
      ip: clientIp(c),
      deviceId: c.req.header("x-device-id"),
    });
    if (wait > 0)
      return c.json({ code: "TOO_MANY_REQUESTS", message: waitMessage(wait) }, 429, {
        "retry-after": String(wait),
      });
    return forward(c, { phoneNumber: phone });
  }

  // /phone-number/verify
  const code = typeof raw.code === "string" ? raw.code.replace(/\D/g, "") : "";
  const clean: Record<string, unknown> = { phoneNumber: phone, code };
  if (typeof raw.disableSession === "boolean") clean.disableSession = raw.disableSession;
  if (raw.updatePhoneNumber === true) clean.updatePhoneNumber = true;
  const existing = phone
    ? (
        await db.execute<{ id: string }>(
          sql`select id from users where phone_number = ${phone} limit 1`,
        )
      ).rows[0]
    : undefined;
  const signingUp = !existing && raw.updatePhoneNumber !== true;
  if (signingUp && raw.acceptTerms !== true && (await codeMatches(phone, code)))
    return c.json({
      status: false,
      consentRequired: true,
      message: "Please agree to the Terms of Use and Privacy Notice to create your account.",
    });
  const res = await forward(c, clean);
  if (res.ok && phone) await otpCodeUsed(phone);
  if (res.ok && signingUp && raw.acceptTerms === true) {
    const out = (await res
      .clone()
      .json()
      .catch(() => null)) as { user?: { id?: string } } | null;
    if (out?.user?.id)
      await recordSignUpConsent(db, out.user.id, {
        channel: fromWebsite(origin) && raw.channel !== "app" ? "web" : "app",
        ip: clientIp(c),
        marketing: raw.marketing === true,
      });
  }
  return res;
}
