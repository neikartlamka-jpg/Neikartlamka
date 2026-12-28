import type { Context as HonoContext } from "hono";
import { ORPCError } from "@orpc/server";
import { sql } from "drizzle-orm";
import { verifyPassword } from "better-auth/crypto";
import {
  parseAssertion,
  parseAttestation,
  STAFF_PASSKEY_ERRORS,
  staffPasskeyRegistrationOptions,
  verifyStaffPasskeyRegistration,
} from "@toumun/auth/staff-passkey";
import type { AdminPasskey } from "@toumun/contracts";
import { auth } from "../../auth";
import type { Db } from "../../db";
import { db } from "../../db";
import { staffPasskeyConfig } from "../../env";
import { authHeaders, requestIp } from "../../lib/client-ip";
import { sendEmail } from "../../lib/notify";
import { isPlaceholderEmail } from "../../lib/pii";
import { badRequest, os, requireStaff } from "../../orpc";
import { audit } from "./audit";
import { finishSecondStep, pendingSecondStepUser } from "./mfa";
import { adminFailureStore } from "./password-sign-in";

/**
 * Staff passkeys (phase2plan.md week 9, "Admin login requires a passkey or authenticator app"). A passkey is a second
 * step after the password, in place of the 6-digit code; it never replaces the password, and the authenticator app
 * stays mandatory (backup codes hang off it, and it is how a lost passkey is recovered).
 *
 * Adding (Security page; any staff member, for themselves): a verified admin session (requireStaff: second step done,
 * within the idle and 12-hour limits), then the password and a current authenticator code right now, then the
 * browser's passkey prompt within 5 minutes, tied to this session. User verification (fingerprint, face, device PIN)
 * is required. Audited (`staff.passkey.add` / `staff.passkey.remove`) and the person is emailed. Removing needs the
 * password. The owner's "reset second factor" removes them all (mfa.ts resetMfa).
 *
 * Signing in: POST /admin/auth/mfa/passkey/options, then /verify, only with the `two_factor` cookie the password step
 * sets. The WebAuthn checks and the session are in Better Auth (packages/auth staff-passkey.ts); here: the same
 * lockout as wrong codes (5 per 15 minutes, per address and per person), Better Auth's own second-step lock, the
 * staff check, the verified-session mark and the audit entry (mfa.ts finishSecondStep).
 */

const MAX_PASSKEYS = 10;
const ADD_WINDOW_MS = 5 * 60_000;
const LOCKED = "Too many wrong tries. Wait 15 minutes and try again.";
const BAD_PASSWORD = "Password is incorrect.";
const BAD_CODE = "That code didn't work. Use the newest 6-digit code from your authenticator app.";
const RESTART = "This sign-in step timed out. Please sign in again with your email and password.";
const PASSKEY_FAILED = "That passkey didn't work. Try again, or use your authenticator app.";

type AuthError = { status?: number; body?: { code?: string; message?: string } };
type Exec = Pick<Db, "execute">;

// Shared -----------------------------------------------------------------------------------------------------------

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

/** The person's passkeys, newest first (Security page). */
export async function listStaffPasskeys(database: Exec, userId: string): Promise<AdminPasskey[]> {
  const r = await database.execute<{ id: string; name: string; created_at: Date; last_used_at: Date | null }>(sql`
    select id, name, created_at, last_used_at from staff_passkeys where user_id = ${userId} order by created_at desc`);
  return r.rows.map((p) => ({
    id: p.id,
    name: p.name,
    createdAt: iso(p.created_at)!,
    lastUsedAt: iso(p.last_used_at),
  }));
}

/** Whether a staff member has a passkey for the second step (the password step tells the sign-in page). */
export async function hasStaffPasskey(database: Exec, userId: string): Promise<boolean> {
  const r = await database.execute(sql`select 1 from staff_passkeys where user_id = ${userId} limit 1`);
  return r.rows.length > 0;
}

async function passwordMatches(database: Exec, userId: string, password: string): Promise<boolean> {
  const r = await database.execute<{ hash: string | null }>(sql`
    select password as hash from auth_accounts where user_id = ${userId} and provider_id = 'credential' limit 1`);
  const hash = r.rows[0]?.hash;
  if (!hash) return false;
  return verifyPassword({ hash, password }).catch(() => false);
}

async function emailPerson(database: Exec, userId: string, subject: string, lines: string[]) {
  const e = await database.execute<{ email: string | null }>(sql`select email from users where id = ${userId}`);
  const to = e.rows[0]?.email;
  if (!to || isPlaceholderEmail(to)) return;
  try {
    await sendEmail(to, subject, lines.join("\n"));
  } catch (err) {
    console.error("[admin-security] passkey email failed", err instanceof Error ? err.message : err);
  }
}

// Security page: add, list, remove ----------------------------------------------------------------------------------

const addChallengeId = (sessionId: string) => `staff-passkey-add:${sessionId}`;

const passkeyAddStart = os.admin.security.passkeyAddStart
  .use(requireStaff())
  .handler(async ({ input, context }) => {
    const { db: database, user } = context;
    const sessionId = context.session?.session.id;
    if (!sessionId) throw new ORPCError("UNAUTHORIZED", { message: "Please sign in again." });
    const store = adminFailureStore();
    const keys = [`ip:${context.ip ?? "unknown"}`, `mfa:${user.id}`];
    if ((await store.lockedFor(keys)) > 0) throw new ORPCError("TOO_MANY_REQUESTS", { message: LOCKED });

    const u = await database.execute<{ email: string; two_factor_enabled: boolean | null; count: number }>(sql`
      select u.email, u.two_factor_enabled,
        (select count(*)::int from staff_passkeys p where p.user_id = u.id) as count
      from users u where u.id = ${user.id}`);
    const row = u.rows[0];
    if (!row?.two_factor_enabled) throw badRequest("Set up your authenticator app first.");
    if (row.count >= MAX_PASSKEYS)
      throw badRequest(`You can have up to ${MAX_PASSKEYS} passkeys. Remove one you no longer use first.`);

    // Fresh proof it's you: the password and a current code, every time (wrong tries count towards the lockout).
    if (!(await passwordMatches(database, user.id, input.password))) {
      await store.fail(keys);
      console.warn("[admin-security] wrong password before adding a passkey", { userId: user.id });
      throw badRequest(BAD_PASSWORD);
    }
    const totp = await auth.api
      .verifyTOTP({ body: { code: input.code }, headers: context.headers })
      .then(() => null)
      .catch((e: unknown) => e as AuthError);
    if (totp) {
      await store.fail(keys);
      console.warn("[admin-security] wrong authenticator code before adding a passkey", { userId: user.id });
      throw badRequest(BAD_CODE);
    }

    const existing = await database.execute<{ credential_id: string; transports: string | null }>(sql`
      select credential_id, transports from staff_passkeys where user_id = ${user.id}`);
    const options = await staffPasskeyRegistrationOptions(
      staffPasskeyConfig,
      { id: user.id, email: row.email },
      existing.rows.map((e) => ({ credentialId: e.credential_id, transports: e.transports })),
    );
    const identifier = addChallengeId(sessionId);
    await database.execute(sql`delete from verifications where identifier = ${identifier}`);
    await database.execute(sql`
      insert into verifications (identifier, value, expires_at)
      values (${identifier}, ${JSON.stringify({ challenge: options.challenge, userId: user.id, name: input.name })},
        ${new Date(Date.now() + ADD_WINDOW_MS).toISOString()}::timestamptz)`);
    return { options: options as unknown as Record<string, unknown> };
  });

const passkeyAddFinish = os.admin.security.passkeyAddFinish
  .use(requireStaff())
  .handler(async ({ input, context }) => {
    const { db: database, user } = context;
    const sessionId = context.session?.session.id;
    if (!sessionId) throw new ORPCError("UNAUTHORIZED", { message: "Please sign in again." });
    // Single use: the challenge goes whatever happens next.
    const ch = await database.execute<{ value: string; expires_at: Date }>(sql`
      delete from verifications where identifier = ${addChallengeId(sessionId)} returning value, expires_at`);
    const row = ch.rows[0];
    const timedOut = badRequest("Adding the passkey took too long. Start again.");
    if (!row || new Date(row.expires_at).getTime() <= Date.now()) throw timedOut;
    let pending: { challenge?: unknown; userId?: unknown; name?: unknown };
    try {
      pending = JSON.parse(row.value) as typeof pending;
    } catch {
      throw timedOut;
    }
    if (pending.userId !== user.id || typeof pending.challenge !== "string" || typeof pending.name !== "string")
      throw timedOut;
    const response = parseAttestation(input.response);
    const made = response
      ? await verifyStaffPasskeyRegistration(staffPasskeyConfig, response, pending.challenge)
      : null;
    if (!made) {
      console.warn("[admin-security] passkey not added: answer didn't check out", { userId: user.id });
      throw badRequest("Couldn't add the passkey. Try again.");
    }
    const name = pending.name;
    // The passkey and its audit entry are written together, or neither is.
    const added = await database.transaction(async (tx) => {
      const ins = await tx.execute<{ id: string; created_at: Date }>(sql`
        insert into staff_passkeys (user_id, name, credential_id, public_key, counter, transports, device_type, backed_up, aaguid)
        values (${user.id}, ${name}, ${made.credentialId}, ${made.publicKey}, ${made.counter}, ${made.transports},
          ${made.deviceType}, ${made.backedUp}, ${made.aaguid})
        on conflict (credential_id) do nothing returning id, created_at`);
      const row = ins.rows[0];
      if (!row) throw badRequest("This passkey is already added.");
      await audit(tx, context, {
        action: "staff.passkey.add",
        entityType: "user",
        entityId: user.id,
        after: { passkey: name, synced: made.backedUp },
      });
      return row;
    });
    await emailPerson(database, user.id, "A passkey was added to your NEIKart admin account", [
      `A passkey called "${pending.name}" was just added to your NEIKart admin account. It can be used instead of the 6-digit code when you sign in.`,
      "",
      "If this wasn't you, tell the owner straight away so they can reset your sign-in and end your sessions.",
    ]);
    return { passkey: { id: added.id, name: pending.name, createdAt: iso(added.created_at)!, lastUsedAt: null } };
  });

const passkeyRemove = os.admin.security.passkeyRemove
  .use(requireStaff())
  .handler(async ({ input, context }) => {
    const { db: database, user } = context;
    const store = adminFailureStore();
    const keys = [`ip:${context.ip ?? "unknown"}`, `mfa:${user.id}`];
    if ((await store.lockedFor(keys)) > 0) throw new ORPCError("TOO_MANY_REQUESTS", { message: LOCKED });
    if (!(await passwordMatches(database, user.id, input.password))) {
      await store.fail(keys);
      console.warn("[admin-security] wrong password before removing a passkey", { userId: user.id });
      throw badRequest(BAD_PASSWORD);
    }
    // The removal and its audit entry are written together, or neither is.
    const gone = await database.transaction(async (tx) => {
      const r = await tx.execute<{ name: string }>(sql`
        delete from staff_passkeys where id = ${input.id} and user_id = ${user.id} returning name`);
      const row = r.rows[0];
      if (!row) throw new ORPCError("NOT_FOUND", { message: "That passkey isn't on your account any more." });
      await audit(tx, context, {
        action: "staff.passkey.remove",
        entityType: "user",
        entityId: user.id,
        before: { passkey: row.name },
      });
      return row;
    });
    await emailPerson(database, user.id, "A passkey was removed from your NEIKart admin account", [
      `The passkey called "${gone.name}" was just removed from your NEIKart admin account. It can no longer be used to sign in.`,
      "",
      "If this wasn't you, tell the owner straight away so they can reset your sign-in and end your sessions.",
    ]);
    return { ok: true as const };
  });

export const staffPasskeyProcedures = { passkeyAddStart, passkeyAddFinish, passkeyRemove };

// Sign-in: the second step with a passkey --------------------------------------------------------------------------

const clientIp = (c: HonoContext) => requestIp(c) ?? "unknown";

async function authErrorCode(res: unknown): Promise<string> {
  if (!(res instanceof Response)) return (res as AuthError | null)?.body?.code ?? "";
  const j = (await res.clone().json().catch(() => null)) as { code?: string } | null;
  return j?.code ?? "";
}

/** Lockout checks shared by both steps: ours (5 per 15 minutes) and Better Auth's second-step lock. */
async function locked(c: HonoContext, keys: string[], pending: string | null): Promise<Response | null> {
  const wait = await adminFailureStore().lockedFor(keys);
  if (wait > 0) {
    const mins = Math.ceil(wait / 60_000);
    return c.json({ message: `Too many tries. Try again in ${mins} minute${mins === 1 ? "" : "s"}.` }, 429, {
      "retry-after": String(Math.ceil(wait / 1000)),
    });
  }
  if (pending) {
    const r = await db.execute(sql`select 1 from two_factors where user_id = ${pending} and locked_until > now()`);
    if (r.rows.length) return c.json({ message: "Too many wrong codes. Wait 15 minutes, then sign in again." }, 429);
  }
  return null;
}

/** POST /admin/auth/mfa/passkey/options: the browser's passkey prompt for the person who just gave their password. */
export async function adminMfaPasskeyOptions(c: HonoContext): Promise<Response> {
  const ip = clientIp(c);
  const pending = await pendingSecondStepUser(c);
  if (!pending) return c.json({ message: RESTART, restart: true }, 401);
  const keys = [`ip:${ip}`, `mfa:${pending}`];
  const stop = await locked(c, keys, pending);
  if (stop) return stop;
  const res = await auth.api
    .staffPasskeySignInOptions({ headers: authHeaders(c), asResponse: true })
    .catch((e: unknown) => e);
  if (!(res instanceof Response) || !res.ok) {
    const why = await authErrorCode(res);
    if (why === STAFF_PASSKEY_ERRORS.INVALID_TWO_FACTOR_COOKIE) return c.json({ message: RESTART, restart: true }, 401);
    if (why === STAFF_PASSKEY_ERRORS.NO_PASSKEY)
      return c.json({ message: "There's no passkey on this account. Use your authenticator app.", noPasskey: true }, 400);
    console.error("[admin-auth] passkey options failed", { ip, why });
    return c.json({ message: "Couldn't start the passkey sign-in. Use your authenticator app instead." }, 500);
  }
  return new Response(await res.text(), {
    status: 200,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/** POST /admin/auth/mfa/passkey/verify `{ response }`: the passkey's answer finishes the sign-in. */
export async function adminMfaPasskeyVerify(c: HonoContext): Promise<Response> {
  const b = (await c.req.json().catch(() => null)) as { response?: unknown } | null;
  const ip = clientIp(c);
  if (!parseAssertion(b?.response)) return c.json({ message: "That passkey answer couldn't be read. Try again." }, 400);
  const pending = await pendingSecondStepUser(c);
  if (!pending) return c.json({ message: RESTART, restart: true }, 401);
  const keys = [`ip:${ip}`, `mfa:${pending}`];
  const stop = await locked(c, keys, pending);
  if (stop) return stop;
  const res = await auth.api
    .staffPasskeySignInVerify({ body: { response: b?.response }, headers: authHeaders(c), asResponse: true })
    .catch((e: unknown) => e);
  if (!(res instanceof Response) || !res.ok) {
    const why = await authErrorCode(res);
    if (why === STAFF_PASSKEY_ERRORS.INVALID_TWO_FACTOR_COOKIE) {
      console.warn("[admin-auth] second step restarted", { ip, why });
      return c.json({ message: RESTART, restart: true }, 401);
    }
    // A wrong passkey, someone else's, or a used or expired challenge: all count towards the lockout.
    await adminFailureStore().fail(keys);
    console.warn("[admin-auth] passkey second step failed", { ip, why });
    if (why === STAFF_PASSKEY_ERRORS.CHALLENGE)
      return c.json({ message: "The passkey request timed out. Try again." }, 400);
    return c.json({ message: PASSKEY_FAILED }, 401);
  }
  return finishSecondStep(c, res, ip, "passkey");
}
