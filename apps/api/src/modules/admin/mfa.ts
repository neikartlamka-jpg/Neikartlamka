import { randomUUID } from "node:crypto";
import type { Context } from "hono";
import { sql } from "drizzle-orm";
import { symmetricEncrypt } from "better-auth/crypto";
import { isStaff } from "@toumun/auth";
import { auth } from "../../auth";
import type { Db } from "../../db";
import { db } from "../../db";
import { noteSignal } from "../../lib/security-alerts";
import { audit } from "./audit";
import { adminFailureStore } from "./password-sign-in";
import { authHeaders, requestIp } from "../../lib/client-ip";
import { staffHttpSession } from "../../lib/staff-http";

/**
 * The admin panel's second step (phase2plan.md exit criteria: "Admin login requires a passkey or authenticator
 * app"). Built on Better Auth's twoFactor plugin (TOTP + one-time backup codes, secrets encrypted with
 * BETTER_AUTH_SECRET in `two_factors`), called in-process so the public /api/auth/two-factor/* routes stay closed.
 *
 *  1. POST /admin/auth/sign-in (password-sign-in.ts) answers `{ next: "code" }` when the staff member has an
 *     authenticator (Better Auth then holds a 10-minute signed `two_factor` cookie instead of a session), or
 *     `{ next: "setup" }` for a first sign-in (a session exists but is not MFA-verified, so requireStaff refuses it).
 *  2. POST /admin/auth/mfa/verify `{ code, method }` finishes the sign-in with an app code or a backup code, or
 *     /admin/auth/mfa/passkey/options + /verify with a passkey added on the Security page (staff-passkeys.ts).
 *  3. POST /admin/auth/mfa/setup `{ password }` starts the authenticator set-up (QR link + backup codes, shown once);
 *     POST /admin/auth/mfa/confirm `{ code }` checks the first code, turns MFA on and marks the session verified.
 *
 * A verified session has `sessions.mfa_at` set; requireStaff (orpc.ts) refuses staff sessions without it, so a
 * phone-OTP session from the shop site never opens the admin panel. The 15-minute idle and 12-hour absolute limits
 * still apply. Wrong codes count towards the same lockout as wrong passwords (5 per 15 minutes per address and per
 * person), and Better Auth locks the second step after 10 wrong codes. Codes are never logged.
 */

const BAD_CODE = "That code didn't work. Use the newest 6-digit code from your authenticator app.";
const RESTART = "This sign-in step timed out. Please sign in again with your email and password.";

const clientIp = (c: Context) =>
  (requestIp(c) ?? "unknown");

const requestId = (c: Context) => c.req.header("x-request-id") ?? randomUUID();

async function body(c: Context): Promise<Record<string, unknown>> {
  const b = (await c.req.json().catch(() => null)) as unknown;
  return b && typeof b === "object" ? (b as Record<string, unknown>) : {};
}

/** The session token Better Auth just set (signed cookie "<token>.<signature>"), or null. */
export function sessionTokenFromCookies(res: Response): string | null {
  for (const cookie of res.headers.getSetCookie()) {
    const m = /(?:^|;\s*)(?:__Secure-)?tb\.session_token=([^;]*)/.exec(cookie);
    if (!m?.[1]) continue;
    const value = decodeURIComponent(m[1]);
    const dot = value.lastIndexOf(".");
    if (dot > 0) return value.slice(0, dot);
  }
  return null;
}

/** Marks a fresh session as having passed the second step, capped at 12 hours from its first sign-in. */
export async function markSessionVerified(database: Db, token: string) {
  await database.execute(sql`
    update sessions set mfa_at = now(), expires_at = least(expires_at, created_at + interval '12 hours') where token = ${token}`);
}

function copyCookies(from: Response, json: unknown, status = 200) {
  const out = new Response(JSON.stringify(json), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
  for (const cookie of from.headers.getSetCookie()) out.headers.append("set-cookie", cookie);
  return out;
}

async function errorMessage(res: Response, fallback: string) {
  const j = (await res.clone().json().catch(() => null)) as { message?: string; code?: string } | null;
  return { code: j?.code ?? "", message: j?.message ?? fallback };
}

/**
 * Who the pending second step belongs to: Better Auth's signed "two_factor" cookie holds a random identifier whose
 * verification row names the user (better-auth plugins/two-factor). Only used to key the lockout; Better Auth checks
 * the cookie's signature itself. A made-up identifier matches no row, so it can't pick someone else's counter.
 */
export async function pendingSecondStepUser(c: Context): Promise<string | null> {
  const m = /(?:^|;\s*)(?:__Secure-)?tb\.two_factor=([^;]*)/.exec(c.req.header("cookie") ?? "");
  if (!m?.[1]) return null;
  let value: string;
  try {
    value = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  const dot = value.lastIndexOf(".");
  const identifier = dot > 0 ? value.slice(0, dot) : "";
  if (!identifier || identifier.length > 200) return null;
  const r = await db.execute<{ value: string }>(sql`
    select value from verifications where identifier = ${identifier} and expires_at > now() limit 1`);
  const userId = r.rows[0]?.value ?? "";
  return /^[0-9a-f-]{36}$/i.test(userId) ? userId : null;
}

/** Step 2 of sign-in: the code from the authenticator app (or a one-time backup code). */
export async function adminMfaVerify(c: Context): Promise<Response> {
  const b = await body(c);
  const method = b.method === "backup" ? "backup" : "totp";
  const raw = typeof b.code === "string" ? b.code.trim() : "";
  const code = method === "totp" ? raw.replace(/\s+/g, "") : raw;
  if (method === "totp" ? !/^\d{6}$/.test(code) : !/^[A-Za-z0-9]{5}-[A-Za-z0-9]{5}$/.test(code))
    return c.json(
      { message: method === "totp" ? "Enter the 6-digit code from your app." : "Enter a backup code like ab12c-3de45." },
      400,
    );
  const ip = clientIp(c);
  // Per address and per person: wrong codes from many addresses still lock the account (same key as set-up/confirm).
  const pending = await pendingSecondStepUser(c);
  const keys = pending ? [`ip:${ip}`, `mfa:${pending}`] : [`ip:${ip}`];
  const store = adminFailureStore();
  const wait = await store.lockedFor(keys);
  if (wait > 0) {
    const mins = Math.ceil(wait / 60_000);
    return c.json({ message: `Too many tries. Try again in ${mins} minute${mins === 1 ? "" : "s"}.` }, 429, {
      "retry-after": String(Math.ceil(wait / 1000)),
    });
  }
  const call = method === "totp" ? auth.api.verifyTOTP : auth.api.verifyBackupCode;
  const res = await call({ body: { code }, headers: authHeaders(c), asResponse: true }).catch(
    (e: unknown) => e as Response,
  );
  if (!(res instanceof Response) || !res.ok) {
    const { code: why } = res instanceof Response ? await errorMessage(res, BAD_CODE) : { code: "" };
    if (why === "INVALID_TWO_FACTOR_COOKIE" || why === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE") {
      console.warn("[admin-auth] second step restarted", { ip, why });
      return c.json({ message: RESTART, restart: true }, 401);
    }
    if (why === "ACCOUNT_TEMPORARILY_LOCKED")
      return c.json({ message: "Too many wrong codes. Wait 15 minutes, then sign in again." }, 429);
    await store.fail(keys);
    noteSignal(db, "staff_login_failed");
    console.warn("[admin-auth] wrong second-step code", { ip, method });
    return c.json({ message: method === "totp" ? BAD_CODE : "That backup code didn't work, or it was used already." }, 401);
  }
  return finishSecondStep(c, res, ip, method === "totp" ? "authenticator app" : "backup code");
}

/**
 * After Better Auth made the session for a passed second step (code, backup code or passkey): staff only, mark the
 * session verified, audit the sign-in and hand the cookies to the browser.
 */
export async function finishSecondStep(c: Context, res: Response, ip: string, secondStep: string): Promise<Response> {
  const data = (await res.clone().json().catch(() => null)) as { token?: string; user?: { id?: string } } | null;
  const token = data?.token ?? sessionTokenFromCookies(res);
  const userId = data?.user?.id;
  if (!token || !userId) return c.json({ message: RESTART, restart: true }, 401);
  const u = await db.execute<{ role: string; banned: boolean }>(sql`select role, banned from users where id = ${userId}`);
  if (!u.rows[0] || u.rows[0].banned || !isStaff(u.rows[0].role)) {
    await db.execute(sql`delete from sessions where token = ${token}`);
    return c.json({ message: "Only NEIKart staff can open the admin panel." }, 403);
  }
  await markSessionVerified(db, token);
  await audit(db, { user: { id: userId }, adminRole: u.rows[0].role, ip, requestId: requestId(c) }, {
    action: "admin.sign_in",
    entityType: "user",
    entityId: userId,
    after: { secondStep },
  });
  return copyCookies(res, { ok: true });
}

/** The signed-in staff member (any session, verified or not), for the set-up step. */
async function staffSession(c: Context) {
  const s = await auth.api.getSession({ headers: c.req.raw.headers, query: { disableCookieCache: true } }).catch(() => null);
  if (!s) return null;
  const r = await db.execute<{ role: string; banned: boolean; two_factor_enabled: boolean | null }>(
    sql`select role, banned, two_factor_enabled from users where id = ${s.user.id}`,
  );
  const u = r.rows[0];
  if (!u || u.banned || !isStaff(u.role)) return null;
  return { session: s, role: u.role, enabled: Boolean(u.two_factor_enabled) };
}

/** Set-up, step 1: confirms the password and returns the authenticator link and the backup codes (shown once). */
export async function adminMfaSetup(c: Context): Promise<Response> {
  const s = await staffSession(c);
  if (!s) return c.json({ message: "Please sign in to continue." }, 401);
  if (s.enabled) return c.json({ message: "Your authenticator app is already set up." }, 409);
  const b = await body(c);
  const password = typeof b.password === "string" ? b.password : "";
  if (!password || password.length > 200) return c.json({ message: "Enter your password." }, 400);
  const ip = clientIp(c);
  const keys = [`ip:${ip}`, `mfa:${s.session.user.id}`];
  const store = adminFailureStore();
  if ((await store.lockedFor(keys)) > 0) return c.json({ message: "Too many tries. Try again in 15 minutes." }, 429);
  const res = await auth.api
    .enableTwoFactor({ body: { password, issuer: "NEIKart admin" }, headers: authHeaders(c), asResponse: true })
    .catch((e: unknown) => e as Response);
  if (!(res instanceof Response) || !res.ok) {
    await store.fail(keys);
    console.warn("[admin-auth] mfa set-up refused", { ip, userId: s.session.user.id });
    return c.json({ message: "Password is incorrect." }, 400);
  }
  const data = (await res.json()) as { totpURI?: string; backupCodes?: string[] };
  if (!data.totpURI || !data.backupCodes) return c.json({ message: "Couldn't start the set-up. Try again." }, 500);
  const secret = new URL(data.totpURI).searchParams.get("secret") ?? "";
  return c.json(
    { totpURI: data.totpURI, secret, backupCodes: data.backupCodes },
    200,
    { "cache-control": "no-store" },
  );
}

/** Set-up, step 2: the first code from the app. Turns MFA on and marks this session verified. */
export async function adminMfaConfirm(c: Context): Promise<Response> {
  const s = await staffSession(c);
  if (!s) return c.json({ message: "Please sign in to continue." }, 401);
  if (s.enabled) return c.json({ message: "Your authenticator app is already set up." }, 409);
  const b = await body(c);
  const code = typeof b.code === "string" ? b.code.replace(/\s+/g, "") : "";
  if (!/^\d{6}$/.test(code)) return c.json({ message: "Enter the 6-digit code from your app." }, 400);
  const ip = clientIp(c);
  const keys = [`ip:${ip}`, `mfa:${s.session.user.id}`];
  const store = adminFailureStore();
  if ((await store.lockedFor(keys)) > 0) return c.json({ message: "Too many tries. Try again in 15 minutes." }, 429);
  const res = await auth.api
    .verifyTOTP({ body: { code }, headers: authHeaders(c), asResponse: true })
    .catch((e: unknown) => e as Response);
  if (!(res instanceof Response) || !res.ok) {
    await store.fail(keys);
    return c.json({ message: BAD_CODE }, 400);
  }
  // Better Auth swapped the session for a new one (new cookie); that one is the verified session.
  const token = sessionTokenFromCookies(res);
  if (token) await markSessionVerified(db, token);
  await audit(db, { user: { id: s.session.user.id }, adminRole: s.role, ip, requestId: requestId(c) }, {
    action: "staff.mfa_enabled",
    entityType: "user",
    entityId: s.session.user.id,
    after: { method: "authenticator app", backupCodes: 10 },
  });
  return copyCookies(res, { ok: true });
}

/**
 * Development and tests only: gives the owner's account the authenticator secret in ADMIN_TOTP_SECRET (base32),
 * so automated sign-in can compute codes. env.ts refuses this variable in production; there the owner sets up
 * their own app on first sign-in. Backup codes are not provisioned (empty list).
 */
export async function provisionOwnerTotp(database: Db, userId: string, base32Secret: string) {
  const ctx = await auth.$context;
  const key = ctx.secretConfig as Parameters<typeof symmetricEncrypt>[0]["key"];
  const secret = await symmetricEncrypt({ key, data: `base32:${base32Secret.toUpperCase().replace(/[\s=]/g, "")}` });
  const backupCodes = await symmetricEncrypt({ key, data: "[]" });
  await database.transaction(async (tx) => {
    await tx.execute(sql`delete from two_factors where user_id = ${userId}`);
    await tx.execute(sql`
      insert into two_factors (secret, backup_codes, user_id, verified) values (${secret}, ${backupCodes}, ${userId}, true)`);
    await tx.execute(sql`update users set two_factor_enabled = true where id = ${userId}`);
  });
}

/**
 * Turns a staff member's second step off (lost phone): the authenticator, the backup codes and every passkey go, and
 * all sessions end. They set up the authenticator again on their next sign-in. Returns how many passkeys went.
 */
export async function resetMfa(database: Db | Parameters<Parameters<Db["transaction"]>[0]>[0], userId: string) {
  const keys = await database.execute(sql`delete from staff_passkeys where user_id = ${userId} returning id`);
  await database.execute(sql`delete from two_factors where user_id = ${userId}`);
  await database.execute(sql`update users set two_factor_enabled = false where id = ${userId}`);
  await database.execute(sql`delete from sessions where user_id = ${userId}`);
  return keys.rows.length;
}

/**
 * "Confirm it's you" for the sensitive actions (lib/staff-session.ts requireRecentSecondStep): a signed-in, verified
 * staff session proves itself again with a fresh authenticator code, and the session's second step is renewed. Same
 * lockout as sign-in (per address and per person).
 */
export async function adminReconfirm(c: Context): Promise<Response> {
  const staff = await staffHttpSession(c, db);
  if (!staff.ok) return c.json({ message: staff.message }, staff.status);
  const b = await body(c);
  const code = typeof b.code === "string" ? b.code.replace(/\s+/g, "") : "";
  if (!/^\d{6}$/.test(code)) return c.json({ message: "Enter the 6-digit code from your app." }, 400);
  const ip = clientIp(c);
  const keys = [`ip:${ip}`, `mfa:${staff.userId}`];
  const store = adminFailureStore();
  const wait = await store.lockedFor(keys);
  if (wait > 0) {
    const mins = Math.ceil(wait / 60_000);
    return c.json({ message: `Too many tries. Try again in ${mins} minute${mins === 1 ? "" : "s"}.` }, 429, {
      "retry-after": String(Math.ceil(wait / 1000)),
    });
  }
  const res = await auth.api
    .verifyTOTP({ body: { code }, headers: authHeaders(c), asResponse: true })
    .catch((e: unknown) => e as Response);
  if (!(res instanceof Response) || !res.ok) {
    await store.fail(keys);
    console.warn("[admin-auth] wrong reconfirm code", { ip });
    return c.json({ message: BAD_CODE }, 401);
  }
  await db.execute(sql`update sessions set mfa_at = now() where id = ${staff.sessionId}`);
  await audit(db, { user: { id: staff.userId }, adminRole: staff.role, ip, requestId: requestId(c) }, {
    action: "admin.reconfirm",
    entityType: "user",
    entityId: staff.userId,
    after: { secondStep: "authenticator app" },
  });
  return c.json({ ok: true }, 200, { "cache-control": "no-store" });
}
