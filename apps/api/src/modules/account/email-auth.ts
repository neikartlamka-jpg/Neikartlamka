import type { Context } from "hono";
import { sql } from "drizzle-orm";
import { isStaff } from "@toumun/auth";
import { auth } from "../../auth";
import { db } from "../../db";
import { allowedOrigins, env } from "../../env";
import { appLinkFor } from "./email-links";
import { currentTermsVersion } from "./router";
import { passesTurnstile } from "../../lib/otp-guard";
import { authHeaders, requestIp } from "../../lib/client-ip";

/**
 * Public email + password routes for customers and shop owners (phase1plan.md: email registration,
 * email sign-in, forgot password). Better Auth does the work; this wrapper adds what it can't know:
 *
 *  - Sign-up must carry `acceptTerms: true`; the consent is written to `consents` with the current
 *    terms/privacy version once the account exists (never for the generic "already registered" answer).
 *  - Only name, email, password and callbackURL are passed on, so no extra user fields (role, banned…)
 *    can ride along. Better Auth also pins the role to "customer" (packages/auth/src/server.ts).
 *  - Staff accounts (any staff role) never use these routes: sign-in answers like a wrong password and a
 *    reset request answers like an unknown email. Staff sign in through /admin/auth/sign-in.
 *  - Placeholder phone addresses (@….invalid) can't be registered.
 */

export const EMAIL_AUTH_PATHS = ["/sign-up/email", "/sign-in/email", "/request-password-reset", "/send-verification-email"] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESET_SENT = { status: true, message: "If this email exists in our system, check your email for the reset link" };

async function isStaffEmail(email: string): Promise<boolean> {
  if (!email) return false;
  const r = await db.execute<{ role: string | null }>(sql`select role from users where lower(email) = ${email} limit 1`);
  // Every staff role (support, finance, catalog, admin, superadmin): a reset link here must never reach a staff account.
  return isStaff(r.rows[0]?.role);
}

/** Re-sends the request to Better Auth with a cleaned JSON body. */
function forward(c: Context, body: Record<string, unknown>): Promise<Response> {
  const headers = authHeaders(c);
  headers.delete("content-length");
  headers.set("content-type", "application/json");
  return auth.handler(new Request(c.req.raw.url, { method: "POST", headers, body: JSON.stringify(body) }));
}

/**
 * The phone apps send `audience` instead of a callback URL. Their links land on a small API page that offers
 * "Open in the app" (custom scheme) and "Continue on the website" (modules/account/email-links.ts).
 */
function siteFor(raw: Record<string, unknown>) {
  if (raw.audience === "seller" || raw.audience === "customer") return { verify: appLinkFor(raw.audience, "verify"), reset: appLinkFor(raw.audience, "reset") };
  return { verify: `${env.WEB_URL}/account/email?verified=1`, reset: `${env.WEB_URL}/account/reset-password` };
}

export async function emailAuthRoute(c: Context): Promise<Response> {
  const path = c.req.path.replace(/^\/api\/auth/, "");
  const raw = (await c.req.raw.clone().json().catch(() => null)) as Record<string, unknown> | null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return c.json({ code: "INVALID_BODY", message: "Send a JSON body." }, 400);
  const email = typeof raw.email === "string" ? raw.email.trim().toLowerCase() : "";

  if (path === "/sign-up/email") {
    if (raw.acceptTerms !== true)
      return c.json({ code: "CONSENT_REQUIRED", message: "Please agree to the Terms of Use and Privacy Notice to continue." }, 400);
    if (!email || email.endsWith(".invalid")) return c.json({ code: "INVALID_EMAIL", message: "Enter a valid email address." }, 400);
    // Invisible Turnstile on the websites (skipped while TURNSTILE_* is blank).
    if (!(await passesTurnstile(c.req.header("origin"), raw.turnstileToken, c.req.header("x-device-id"))))
      return c.json({ code: "TURNSTILE_FAILED", message: "We couldn't check this browser. Please reload the page and try again." }, 400);
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    if (name.length < 2 || name.length > 60) return c.json({ code: "INVALID_NAME", message: "Please enter your name." }, 400);
    const clean: Record<string, unknown> = { name, email, password: raw.password };
    clean.callbackURL = typeof raw.callbackURL === "string" ? raw.callbackURL : siteFor(raw).verify;
    const res = await forward(c, clean);
    if (res.ok) await recordSignUpConsent(c, res, raw.channel === "app" ? "app" : "web");
    return res;
  }

  if (await isStaffEmail(email)) {
    console.warn("[email-auth] staff email on a public route", { path, email });
    if (path === "/sign-in/email") return c.json({ code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" }, 401);
    return c.json(path === "/request-password-reset" ? RESET_SENT : { status: true });
  }
  const rest: Record<string, unknown> = { ...raw };
  delete rest.audience;
  if (path === "/request-password-reset" && typeof rest.redirectTo !== "string") rest.redirectTo = siteFor(raw).reset;
  if (path === "/send-verification-email" && typeof rest.callbackURL !== "string") rest.callbackURL = siteFor(raw).verify;
  return forward(c, rest);
}

async function recordSignUpConsent(c: Context, res: Response, channel: "web" | "app") {
  const out = (await res
    .clone()
    .json()
    .catch(() => null)) as { user?: { id?: string } } | null;
  const id = out?.user?.id;
  // The "already registered" answer carries a made-up id: only a real, just-created account gets a consent row.
  if (!id || !UUID.test(id)) return;
  const ip = requestIp(c);
  const origin = c.req.header("origin");
  const via = channel === "app" || !origin || !allowedOrigins.includes(origin) ? "app" : "web";
  const version = await currentTermsVersion(db);
  await db.execute(sql`
    insert into consents (user_id, purpose, notice_version, channel, ip_address)
    select ${id}::uuid, 'terms_privacy', ${version}, ${via}, ${ip}
    where exists (select 1 from users where id = ${id}::uuid and created_at > now() - interval '5 minutes')
      and not exists (select 1 from consents where user_id = ${id}::uuid and purpose = 'terms_privacy' and withdrawn_at is null)`);
}
