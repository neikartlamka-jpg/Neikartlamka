import { randomUUID } from "node:crypto";
import type { Context } from "hono";
import { sql } from "drizzle-orm";
import { verifyPassword } from "better-auth/crypto";
import { hasRole, isStaff } from "@toumun/auth";
import { auth } from "../../auth";
import type { Db } from "../../db";
import { db } from "../../db";
import { noteSignal } from "../../lib/security-alerts";
import { env } from "../../env";
import { memoryFailureStore, valkeyFailureStore, type FailureStore } from "../../lib/failure-store";
import { Valkey } from "../../lib/valkey";
import { audit } from "./audit";
import { provisionOwnerTotp } from "./mfa";
import { authHeaders, requestIp } from "../../lib/client-ip";
import { maskEmail } from "../../lib/pii";

/**
 * Admin panel sign-in: email + password, for accounts with the admin role only.
 *
 *  - Wrong password, unknown email and non-admin accounts all get the same answer, after the same work
 *    (a password check always runs), so the response doesn't reveal which emails are staff.
 *  - 5 failed tries per 15 minutes from one address, or against one email, lock that address/email out
 *    for the rest of the window. Counted in Valkey (VALKEY_URL), so every API process shares one count and
 *    a restart doesn't wipe it; in memory only when Valkey isn't configured or can't be reached.
 *  - Failures are logged with email, address and reason — never the password.
 *  - The session is Better Auth's own cookie (httpOnly, SameSite=Lax, Secure in production).
 */

const WINDOW_MS = 15 * 60_000;
const MAX_FAILS = 5;
const INCORRECT = "Email or password is incorrect.";
/** Hash of a random string: compared against when the account doesn't exist, so timing stays the same. */
const DECOY_HASH = "7c1a5b6f0b3e4d29a6f1c2e8d4b7a903:" + "0".repeat(128);

let store: FailureStore = env.VALKEY_URL
  ? valkeyFailureStore(new Valkey(env.VALKEY_URL), `tb:${env.NODE_ENV}:admin-signin:`, { windowMs: WINDOW_MS, max: MAX_FAILS })
  : memoryFailureStore({ windowMs: WINDOW_MS, max: MAX_FAILS });

/** The shared lockout counter (the second step in mfa.ts counts its wrong codes here too). */
export const adminFailureStore = () => store;

/** Test helper: forget every failed try. */
export const resetAdminSignInLimits = () => store.reset();
/** Test helper: swap the failure store (e.g. a Valkey store on a test prefix). */
export const useAdminSignInStore = (s: FailureStore) => {
  store = s;
};

const clientIp = (c: Context) =>
  (requestIp(c) ?? "unknown");

export async function adminPasswordSignIn(c: Context): Promise<Response> {
  const body = (await c.req.json().catch(() => null)) as {
    email?: unknown;
    password?: unknown;
  } | null;
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!email || !password || email.length > 200 || password.length > 200)
    return c.json({ message: "Enter your email and password." }, 400);

  const ip = clientIp(c);
  const keys = [`ip:${ip}`, `email:${email}`];
  const wait = await store.lockedFor(keys);
  if (wait > 0) {
    console.warn("[admin-auth] locked out", { email: maskEmail(email), ip });
    const mins = Math.ceil(wait / 60_000);
    return c.json(
      { message: `Too many tries. Try again in ${mins} minute${mins === 1 ? "" : "s"}.` },
      429,
      { "retry-after": String(Math.ceil(wait / 1000)) },
    );
  }

  const r = await db.execute<{
    id: string;
    role: string;
    banned: boolean;
    hash: string | null;
  }>(sql`
    select u.id, u.role, u.banned, a.password as hash from users u
    left join auth_accounts a on a.user_id = u.id and a.provider_id = 'credential'
    where lower(u.email) = ${email} limit 1`);
  const u = r.rows[0];
  const passwordOk = await verifyPassword({ hash: u?.hash ?? DECOY_HASH, password }).catch(
    () => false,
  );
  const reason = !u
    ? "unknown email"
    : !u.hash
      ? "no password set"
      : !passwordOk
        ? "wrong password"
        : u.banned
          ? "blocked account"
          : !isStaff(u.role)
            ? "not staff"
            : null;
  if (reason || !u) {
    await store.fail(keys);
    noteSignal(db, "staff_login_failed");
    console.warn("[admin-auth] failed sign-in", { email: maskEmail(email), ip, reason });
    return c.json({ message: INCORRECT }, 401);
  }

  // Better Auth creates the session and its signed cookie (called in-process; its public HTTP route is closed in app.ts).
  const res = await auth.api.signInEmail({
    body: { email, password, rememberMe: true },
    headers: authHeaders(c),
    asResponse: true,
  });
  if (!res.ok) {
    await store.fail(keys);
    console.warn("[admin-auth] failed sign-in", { email: maskEmail(email), ip, reason: `auth ${res.status}` });
    return c.json({ message: INCORRECT }, 401);
  }
  await store.clear(`email:${email}`);
  const signedIn = (await res
    .clone()
    .json()
    .catch(() => null)) as { token?: string; twoFactorRedirect?: boolean } | null;
  // With an authenticator set up, Better Auth made no session yet: it holds a 10-minute signed "two_factor" cookie
  // and the code step (mfa.ts adminMfaVerify) makes the session. Without one, this is a first sign-in: the session
  // exists but isn't MFA-verified, so it can only set up the authenticator (requireStaff refuses everything else).
  const next = signedIn?.twoFactorRedirect ? "code" : "setup";
  // The code step opens on "Use your passkey" when the person has added one (staff-passkeys.ts). Only said after a
  // correct password, so it reveals nothing to someone guessing.
  const passkey =
    next === "code" &&
    (await db.execute(sql`select 1 from staff_passkeys where user_id = ${u.id} limit 1`)).rows.length > 0;
  // Admin sessions end 12 hours after sign-in at the latest (the 15-minute idle limit is checked in orpc.ts requireStaff).
  if (signedIn?.token)
    await db.execute(sql`update sessions set expires_at = least(expires_at, now() + interval '12 hours') where token = ${signedIn.token}`);
  await audit(
    db,
    {
      user: { id: u.id },
      adminRole: u.role,
      ip,
      requestId: c.req.header("x-request-id") ?? randomUUID(),
    },
    { action: "admin.sign_in_password", entityType: "user", entityId: u.id, after: { next } },
  );
  const out = c.json({ ok: true, next, ...(passkey ? { passkey: true } : {}) });
  for (const cookie of res.headers.getSetCookie()) out.headers.append("set-cookie", cookie);
  out.headers.set("cache-control", "no-store");
  return out;
}

/**
 * Creates or updates the owner's admin account from ADMIN_EMAIL / ADMIN_PASSWORD_HASH (run on API start).
 * There is no public sign-up for staff: this is the only way an email/password account comes to exist.
 */
export async function syncAdminFromEnv(
  database: Db,
  email: string | undefined,
  passwordHash: string | undefined,
  /** Development/tests only (env.ts refuses it in production): the owner's authenticator secret, base32. */
  totpSecret?: string,
) {
  if (!email || !passwordHash) return null;
  const e = email.trim().toLowerCase();
  const id = await database.transaction(async (tx) => {
    const found = await tx.execute<{ id: string; role: string }>(
      sql`select id, role from users where lower(email) = ${e} limit 1`,
    );
    let id = found.rows[0]?.id;
    if (!id) {
      const ins = await tx.execute<{ id: string }>(sql`
        insert into users (name, email, email_verified, role) values ('NEIKart admin', ${e}, true, 'admin,superadmin') returning id`);
      id = ins.rows[0]!.id;
    } else {
      const role = found.rows[0]!.role;
      if (!hasRole(role, "admin")) {
        await tx.execute(
          sql`update users set role = ${role === "customer" ? "admin,superadmin" : `${role},admin,superadmin`}, updated_at = now() where id = ${id}`,
        );
      }
      await tx.execute(
        sql`update users set banned = false, email_verified = true where id = ${id}`,
      );
    }
    const acc = await tx.execute(sql`
      update auth_accounts set password = ${passwordHash}, updated_at = now() where user_id = ${id} and provider_id = 'credential' returning id`);
    if (!acc.rows[0]) {
      await tx.execute(
        sql`insert into auth_accounts (account_id, provider_id, user_id, password) values (${id}, 'credential', ${id}, ${passwordHash})`,
      );
    }
    // Only the env email is the password-managed owner: an earlier ADMIN_EMAIL loses its password, admin role and
    // sessions. Staff who joined through an invitation (admin.staff.invite) keep theirs.
    const old = await tx.execute<{ id: string }>(sql`
      select u.id from users u join auth_accounts a on a.user_id = u.id and a.provider_id = 'credential'
      where u.id <> ${id} and (',' || u.role || ',' like '%,admin,%' or ',' || u.role || ',' like '%,superadmin,%')
        and not exists (select 1 from staff_invites i where i.accepted_by = u.id)`);
    for (const o of old.rows) {
      await tx.execute(
        sql`delete from auth_accounts where user_id = ${o.id} and provider_id = 'credential'`,
      );
      await tx.execute(sql`delete from sessions where user_id = ${o.id}`);
      await tx.execute(sql`
        update users set role = coalesce(nullif(array_to_string(array(
          select r from unnest(string_to_array(role, ',')) r where r not in ('admin', 'superadmin')), ','), ''), 'customer'), updated_at = now()
        where id = ${o.id}`);
    }
    return id;
  });
  if (totpSecret) await provisionOwnerTotp(database, id, totpSecret);
  return id;
}

/** The seeded demo staff (packages/db seed): phone → the sign-in email they get in development. */
export const DEMO_STAFF = [
  { phone: "+919800000301", email: "support@demo.neikart.test" },
  { phone: "+919800000302", email: "finance@demo.neikart.test" },
  { phone: "+919800000303", email: "catalog@demo.neikart.test" },
] as const;

/**
 * Development and tests only (called when ADMIN_TOTP_SECRET is set, which env.ts refuses in production): lets QA
 * sign in to the admin panel as each seeded demo staff role (support, finance, catalogue) to check menus and
 * permissions. They get a `@demo.neikart.test` email (a reserved test domain), the owner's password hash
 * (ADMIN_PASSWORD_HASH, so no new password exists anywhere) and the development authenticator secret. Only
 * accounts that still have a staff role below admin are touched; real staff are never changed. They also get the
 * current staff terms recorded (a `terms_privacy` consent for the current terms + privacy versions, channel web), so
 * QA lands on each role's dashboard instead of stopping at the consent screen; a real new staff member still sees it.
 */
export async function syncDemoStaff(database: Db, passwordHash: string | undefined, totpSecret: string | undefined) {
  if (!passwordHash || !totpSecret || process.env.NODE_ENV === "production") return [];
  const ready: string[] = [];
  for (const d of DEMO_STAFF) {
    const r = await database.execute<{ id: string; role: string }>(
      sql`select id, role from users where phone_number = ${d.phone} limit 1`,
    );
    const u = r.rows[0];
    if (!u || !isStaff(u.role) || hasRole(u.role, "admin")) continue;
    await database.transaction(async (tx) => {
      await tx.execute(sql`
        update users set email = ${d.email}, email_verified = true, updated_at = now()
        where id = ${u.id} and not exists (select 1 from users o where lower(o.email) = ${d.email} and o.id <> ${u.id})`);
      const acc = await tx.execute(sql`
        update auth_accounts set password = ${passwordHash}, updated_at = now() where user_id = ${u.id} and provider_id = 'credential' returning id`);
      if (!acc.rows[0])
        await tx.execute(
          sql`insert into auth_accounts (account_id, provider_id, user_id, password) values (${u.id}, 'credential', ${u.id}, ${passwordHash})`,
        );
    });
    await provisionOwnerTotp(database, u.id, totpSecret);
    // Same version string as account.acceptConsent ("<terms version>:<privacy version>"); only when not on file yet.
    await database.execute(sql`
      with v as (
        select coalesce((select version from cms_pages where slug = 'terms'), 1)::text || ':' ||
               coalesce((select version from cms_pages where slug = 'privacy'), 1)::text as version)
      insert into consents (user_id, purpose, notice_version, channel, ip_address)
      select ${u.id}::uuid, 'terms_privacy', v.version, 'web', null from v
      where v.version is distinct from (select c.notice_version from consents c
        where c.user_id = ${u.id}::uuid and c.purpose = 'terms_privacy' and c.withdrawn_at is null order by c.given_at desc limit 1)`);
    ready.push(d.email);
  }
  return ready;
}
